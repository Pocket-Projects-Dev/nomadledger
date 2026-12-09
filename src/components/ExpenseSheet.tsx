"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Delete, Minus, Plus, Trash2 } from "lucide-react";
import { getDb } from "@/lib/local/db";
import { saveExpense, setExpenseDeleted, todayLocal } from "@/lib/local/repo";
import { ensureRate, type RateResult } from "@/lib/fx/client";
import { computeExpense } from "@/lib/sync/compute";
import { validateSplit, type SplitSpec } from "@/lib/ledger/split";
import { exponentOf, COMMON_CURRENCIES, isCurrencyCode } from "@/lib/money/currencies";
import Decimal from "decimal.js";
import { convertMinor, formatMoney, normaliseRate, parseAmount, rateFromAmounts, toDecimalString } from "@/lib/money/money";
import { describeExpenseChange } from "@/lib/ledger/history";
import { walletState } from "@/lib/ledger/wallets";
import type { LocalTopup, LocalWallet } from "@/lib/local/types";
import { Banknote, CreditCard, ListChecks, ScanLine, Smartphone } from "lucide-react";
import { prepareFile } from "@/lib/plan/files";
import { amountInputText } from "@/lib/scan/receipt";
import { ItemsEditor } from "./ItemsEditor";
import { feeLabel, withFee } from "@/lib/fx/fee";
import type { FxMethod, LocalExpense, LocalMember, LocalTrip } from "@/lib/local/types";
import { Avatar, Money, Segmented, Sheet, haptic, toast, useSubmit } from "./ui";
import { CATEGORIES, categoryOf } from "./categories";

type SplitMode = "equal" | "exact" | "percent" | "shares";

/** Values to start a new expense with (a friend's request being reviewed). UI only: saving is unchanged. */
export type ExpensePrefill = {
  amount: string; currency: string; title: string; category: string; date: string; payerId: string;
  splitIds: string[]; notes: string | null;
};

export function ExpenseSheet({ open, onClose, trip, members: liveMembers, allMembers, expense, lastExpense, wallets = [], topups = [], expenses = [], prefill = null, onSaved, heading }: {
  open: boolean; onClose: () => void; trip: LocalTrip; members: LocalMember[]; allMembers: LocalMember[]; expense: LocalExpense | null; lastExpense: LocalExpense | null;
  wallets?: LocalWallet[]; topups?: LocalTopup[]; expenses?: LocalExpense[];
  prefill?: ExpensePrefill | null; onSaved?: (id: string) => void; heading?: string;
}) {
  // People removed from the trip still show up in old expenses that include them.
  const members = useMemo(() => {
    if (!expense) return liveMembers;
    const inSplit = new Set([expense.payerMemberId, ...Object.keys(expense.shares)]);
    return [...liveMembers, ...allMembers.filter((m) => m.deleted && inSplit.has(m.id))];
  }, [liveMembers, allMembers, expense]);
  const owner = members.find((m) => m.isOwner) ?? members[0];
  const [amountStr, setAmountStr] = useState("");
  const [currency, setCurrency] = useState(trip.baseCurrency);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("food");
  const [date, setDate] = useState(todayLocal());
  const [payer, setPayer] = useState(owner?.id ?? "");
  const [walletId, setWalletId] = useState<string | null>(null);
  const [payMethod, setPayMethod] = useState<"cash" | "upi" | "card" | "other" | null>(null);
  const [mode, setMode] = useState<SplitMode>("equal");
  const [equalIds, setEqualIds] = useState<string[]>([]);
  const [exact, setExact] = useState<Record<string, string>>({});
  const [percent, setPercent] = useState<Record<string, string>>({});
  const [shares, setShares] = useState<Record<string, number>>({});
  const [fx, setFx] = useState<RateResult | null>(null);
  const [fxLoading, setFxLoading] = useState(false);
  const [rateOverride, setRateOverride] = useState("");
  const [charged, setCharged] = useState("");
  const [notes, setNotes] = useState("");
  const [showSplit, setShowSplit] = useState(false);
  const [showItems, setShowItems] = useState(false);
  const [showCurrency, setShowCurrency] = useState(false);
  const [saving, submit] = useSubmit();
  const [scanning, setScanning] = useState(false);
  const [scanMsg, setScanMsg] = useState<string | null>(null);
  const scanRef = useRef<HTMLInputElement>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const held = useRef(false);

  // Reset whenever the sheet opens, using the expense being edited or smart defaults from the last one.
  useEffect(() => {
    if (!open) return;
    setShowItems(false);
    const ids = members.map((m) => m.id);
    if (expense) {
      setAmountStr(trimZeros(toDecimalString(BigInt(expense.originalAmount), expense.originalCurrency)));
      setCurrency(expense.originalCurrency);
      setTitle(expense.title);
      setCategory(expense.category);
      setDate(expense.localDate);
      setPayer(expense.payerMemberId);
      setWalletId(expense.walletId ?? null);
      setPayMethod(expense.payMethod ?? (expense.walletId ? "card" : null));
      setNotes(expense.notes ?? "");
      setRateOverride(expense.fxMethod === "manual" ? expense.fxRate : "");
      setCharged("");
      const sp = expense.split;
      setMode(sp.type);
      setEqualIds(sp.type === "equal" ? sp.members : ids);
      setExact(sp.type === "exact" ? Object.fromEntries(Object.entries(sp.amounts).map(([k, v]) => [k, toDecimalString(BigInt(v), expense.originalCurrency)])) : {});
      setPercent(sp.type === "percent" ? Object.fromEntries(Object.entries(sp.bps).map(([k, v]) => [k, String(v / 100)])) : {});
      setShares(sp.type === "shares" ? sp.shares : Object.fromEntries(ids.map((id) => [id, 1])));
      setShowSplit(sp.type !== "equal");
      setFx(expense.fxMethod === "same" ? null : { rate: expense.fxRate, rateDate: expense.fxRateDate, method: expense.fxMethod });
    } else {
      setAmountStr("");
      setCurrency(lastExpense?.originalCurrency ?? trip.baseCurrency);
      setTitle("");
      setCategory(lastExpense?.category ?? "food");
      setDate(todayLocal());
      // Smart default: if the last expense went on a shared card, this one probably does too.
      const lastCard = lastExpense?.walletId ? wallets.find((w) => w.id === lastExpense.walletId) : undefined;
      setWalletId(lastCard?.id ?? null);
      setPayer(lastCard?.holderMemberId ?? owner?.id ?? "");
      setPayMethod(lastCard ? "card" : lastExpense?.payMethod && lastExpense.payMethod !== "card" ? lastExpense.payMethod : null);
      setNotes("");
      setRateOverride("");
      setCharged("");
      setMode("equal");
      setEqualIds(ids);
      setExact({});
      setPercent({});
      setShares(Object.fromEntries(ids.map((id) => [id, 1])));
      setShowSplit(false);
      if (prefill) {
        setAmountStr(prefill.amount);
        setCurrency(prefill.currency);
        setTitle(prefill.title);
        setCategory(prefill.category);
        setDate(prefill.date);
        setWalletId(null);
        setPayMethod(null);
        setPayer(ids.includes(prefill.payerId) ? prefill.payerId : owner?.id ?? "");
        const chosen = prefill.splitIds.filter((id) => ids.includes(id));
        setEqualIds(chosen.length ? chosen : ids);
        setShowSplit(chosen.length > 0 && chosen.length < ids.length);
        setNotes(prefill.notes ?? "");
      }
    }
    setScanMsg(null);
  }, [open, expense, prefill]); // eslint-disable-line react-hooks/exhaustive-deps

  // Look up the day's rate for foreign currencies (cached on the device for offline use).
  useEffect(() => {
    if (!open || currency === trip.baseCurrency) { setFx(null); return; }
    if (expense && expense.originalCurrency === currency && expense.localDate === date && expense.fxMethod !== "provisional") return;
    let cancelled = false;
    setFxLoading(true);
    void ensureRate(currency, trip.baseCurrency, date).then((r) => {
      if (!cancelled) { setFx(r); setFxLoading(false); }
    });
    return () => { cancelled = true; };
  }, [open, currency, date, trip.baseCurrency]); // eslint-disable-line react-hooks/exhaustive-deps

  const exp = exponentOf(currency);
  const original = parseAmount(amountStr || "0", currency) ?? 0n;
  const foreign = currency !== trip.baseCurrency;

  // Paying with a shared card in its own currency: the real cost is what you paid to load it.
  const wallet = walletId ? wallets.find((w) => w.id === walletId) ?? null : null;
  const feeBps = wallet?.fxFeeBps ?? 0;
  const cardRate = useMemo(() => (wallet && wallet.currency === currency && currency !== trip.baseCurrency
    ? walletState(wallet, topups, expenses, trip.baseCurrency).cardRate : null), [wallet, currency, topups, expenses, trip.baseCurrency]);

  const rate: { value: string; method: FxMethod; date: string | null } | null = useMemo(() => {
    if (!foreign) return { value: "1", method: "same", date: null };
    const chargedMinor = charged ? parseAmount(charged, trip.baseCurrency) : null;
    if (chargedMinor && original > 0n) {
      try { return { value: rateFromAmounts(original, currency, chargedMinor, trip.baseCurrency), method: "manual", date }; } catch { /* fall through */ }
    }
    if (rateOverride) {
      try { return { value: normaliseRate(rateOverride), method: "manual", date }; } catch { return null; }
    }
    if (cardRate) {
      try { return { value: normaliseRate(cardRate), method: "manual", date }; } catch { /* fall through */ }
    }
    // Paid with a card that charges a forex fee: the day's rate plus the fee.
    if (fx && feeBps > 0 && fx.method !== "same") {
      return { value: withFee(fx.rate, feeBps), method: fx.method === "provisional" ? "provisional" : "manual", date: fx.rateDate };
    }
    return fx ? { value: fx.rate, method: fx.method, date: fx.rateDate } : null;
  }, [foreign, charged, original, currency, trip.baseCurrency, rateOverride, cardRate, fx, date, feeBps]);
  const usingCardRate = !!cardRate && !charged && !rateOverride;

  const spec: SplitSpec = useMemo(() => {
    if (mode === "equal") return { type: "equal", members: equalIds };
    if (mode === "exact") return { type: "exact", amounts: Object.fromEntries(Object.entries(exact).map(([k, v]) => [k, (parseAmount(v || "0", currency) ?? 0n).toString()]).filter(([, v]) => v !== "0")) };
    if (mode === "percent") return { type: "percent", bps: Object.fromEntries(Object.entries(percent).map(([k, v]) => [k, Math.round((Number(v) || 0) * 100)]).filter(([, v]) => v !== 0)) };
    return { type: "shares", shares: Object.fromEntries(Object.entries(shares).filter(([, v]) => v > 0)) };
  }, [mode, equalIds, exact, percent, shares, currency]);

  const splitProblem = original > 0n ? validateSplit(spec, original) : null;
  const preview = useMemo(() => {
    if (!rate || original <= 0n || splitProblem || !payer) return null;
    try {
      return computeExpense({ originalAmount: original.toString(), originalCurrency: currency, baseCurrency: trip.baseCurrency, fxRate: rate.value, payerMemberId: payer, split: spec });
    } catch { return null; }
  }, [rate, original, splitProblem, payer, currency, trip.baseCurrency, spec]);

  const rateTyped = rateOverride.trim() !== "";
  const rateInvalid = rateTyped && rate === null;

  // The official daily rate, when known, sits next to a rate you typed or got from a card charge,
  // so the card/forex markup can be shown now and in Insights.
  const refRate: string | null = rate?.method === "manual"
    ? (fx && fx.method === "daily" ? fx.rate : expense?.fxRefRate ?? null)
    : null;
  const markup = useMemo(() => {
    if (!refRate || !rate || !preview || original <= 0n) return null;
    try {
      const atRef = convertMinor(original, currency, trip.baseCurrency, refRate);
      const pct = new Decimal(rate.value).div(refRate).minus(1).mul(100).toDecimalPlaces(1).toNumber();
      return { cost: BigInt(preview.baseAmount) - atRef, pct };
    } catch { return null; }
  }, [refRate, rate, preview, original, currency, trip.baseCurrency]);

  const canSave = original > 0n && !!rate && !splitProblem && !!payer && !!preview && !saving;

  const save = (addAnother: boolean) => submit(async () => {
    if (!canSave || !rate) return;
    const savedId = await saveExpense({
      id: expense?.id,
      tripId: trip.id,
      title: title.trim() || categoryOf(category).label,
      category,
      localDate: date,
      originalAmount: original.toString(),
      originalCurrency: currency,
      fxRate: rate.value,
      fxRateDate: rate.date,
      fxMethod: rate.method,
      fxRefRate: refRate,
      walletId: wallet ? wallet.id : null,
      payMethod: wallet ? "card" : payMethod,
      payerMemberId: wallet ? wallet.holderMemberId : payer,
      split: spec,
      notes: notes.trim() || null,
    });
    haptic(15);
    onSaved?.(savedId);
    if (onSaved) addAnother = false;
    toast(addAnother && !expense ? "Saved. Add the next one." : navigator.onLine ? "Saved" : "Saved on this device. It will sync when you're back online.");
    if (addAnother && !expense) {
      setAmountStr(""); setTitle(""); setNotes(""); setCharged(""); setRateOverride("");
    } else {
      onClose();
    }
  });

  /** Scan receipt: fills amount, currency, what for and the day. Never saves by itself. */
  async function scan(f: File | undefined) {
    if (!f) return;
    if (!navigator.onLine) { setScanMsg("Scanning needs signal. Type it in for now."); return; }
    setScanning(true); setScanMsg(null);
    try {
      const prep = await prepareFile(f);
      if (!prep.ok || prep.type === "application/pdf") { setScanMsg(prep.ok ? "Use a photo or screenshot." : prep.error); return; }
      const body = new FormData();
      body.set("file", new File([prep.blob], prep.name, { type: prep.type }));
      body.set("currency", currency);
      const r = await fetch("/api/scan/receipt", { method: "POST", body });
      const j = (await r.json().catch(() => ({}))) as { guess?: { amount: string | null; currency: string; title: string | null; date: string | null } | null; error?: string };
      const g = j.guess;
      if (!r.ok || !g) { setScanMsg(j.error ?? "Couldn't read that. Type it in."); return; }
      const filled: string[] = [];
      if (g.amount) { setAmountStr(amountInputText(g.amount)); filled.push("amount"); }
      if (g.currency && isCurrencyCode(g.currency)) setCurrency(g.currency);
      if (g.title) { setTitle(g.title.slice(0, 120)); filled.push("what for"); }
      if (g.date && g.date <= todayLocal()) { setDate(g.date); filled.push("day"); }
      setScanMsg(filled.length ? `Filled ${filled.join(", ")}. Check them, then save.` : "Couldn't find an amount. Type it in.");
    } catch {
      setScanMsg("Couldn't reach the server. Try again.");
    } finally {
      setScanning(false);
    }
  }

  // Keypad (on-screen and physical keyboard).
  function press(k: string) {
    haptic(5);
    setAmountStr((s) => {
      if (k === "back") return s.slice(0, -1);
      if (k === ".") return exp === 0 || s.includes(".") ? s : (s || "0") + ".";
      const [, dec] = s.split(".");
      if (dec !== undefined && dec.length >= exp) return s;
      if (s === "0") return k;
      if (s.replace(".", "").length >= 13) return s;
      return s + k;
    });
  }
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) return;
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === "." || e.key === ",") press(".");
      else if (e.key === "Backspace") press("back");
      else if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void save(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }); // re-bind each render so save() sees current state

  const history = useLiveQuery(async () => (expense ? getDb().history.where("entityId").equals(expense.id).sortBy("version") : []), [expense?.id]);
  const nameOf = (id: string) => {
    const m = allMembers.find((x) => x.id === id);
    return m?.isOwner ? "You" : m?.displayName ?? "Someone";
  };

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={heading ?? (expense ? "Edit expense" : "Add expense")}
      footer={
        <button
          className="btn btn-primary w-full"
          disabled={!canSave}
          onPointerDown={() => { held.current = false; holdTimer.current = setTimeout(() => { held.current = true; void save(true); }, 550); }}
          onPointerUp={() => { if (holdTimer.current) clearTimeout(holdTimer.current); }}
          onPointerLeave={() => { if (holdTimer.current) clearTimeout(holdTimer.current); }}
          onClick={() => { if (!held.current) void save(false); held.current = false; }}
        >
          {expense ? "Save changes" : "Save expense"}
        </button>
      }
    >
      {!expense && !prefill ? (
        <>
          <input ref={scanRef} type="file" accept="image/*" hidden onChange={(e) => { void scan(e.target.files?.[0]); e.target.value = ""; }} />
          <button type="button" className="btn btn-quiet mb-3 w-full" disabled={scanning} onClick={() => scanRef.current?.click()}>
            <ScanLine size={16} /> {scanning ? "Reading…" : "Scan receipt or UPI screenshot"}
          </button>
          {scanMsg ? <p className="-mt-1 mb-3 text-[13px] text-muted" role="status">{scanMsg}</p> : null}
        </>
      ) : null}
      {/* amount */}
      <div className="mb-3 flex items-end justify-between gap-3">
        <button type="button" className={`chip text-[15px] font-bold ${foreign ? "is-foreign" : ""}`} onClick={() => setShowCurrency((v) => !v)} aria-expanded={showCurrency} aria-label={`Currency: ${currency}. Change`}>
          {currency}
        </button>
        <p className="display num min-w-0 flex-1 truncate text-right text-[44px] font-extrabold leading-none" aria-live="polite">
          {amountStr ? groupDigits(amountStr) : <span className="text-muted">0</span>}
        </p>
      </div>
      {showCurrency ? <CurrencyPicker value={currency} base={trip.baseCurrency} onPick={(c) => { setCurrency(c); setShowCurrency(false); }} /> : null}

      {foreign ? (
        <div className="mb-3 rounded-xl bg-sunken p-3 text-[13px]">
          {fxLoading && !rate ? (
            <p className="text-muted">Looking up today&apos;s rate…</p>
          ) : rate ? (
            <p>
              1 {currency} = <span className="num font-semibold">{rate.value}</span> {trip.baseCurrency}
              {preview ? <> · <Money minor={preview.baseAmount} currency={trip.baseCurrency} className="font-semibold" /></> : null}
              <span className="block text-muted">
                {rate.method === "daily" ? `Daily reference rate${rate.date ? ` for ${rate.date}` : ""}` :
                 rate.method === "provisional" ? "Offline: using your last saved rate. Check it when you're back online." :
                 "Your rate"}
              </span>
            </p>
          ) : (
            <p className="text-owe">No saved rate for {currency} on this device. Enter the rate or what your card charged.</p>
          )}
          {rateInvalid ? <p className="mt-1 text-danger">Check the rate: digits and one dot, like 83.25.</p> : null}
          {usingCardRate ? <p className="mt-1 text-muted">Using {wallet?.name}&apos;s load rate from your top-ups.</p> : null}
          {!usingCardRate && !charged && !rateOverride && feeBps > 0 && fx ? (
            <p className="mt-1 text-muted">Includes {wallet?.name}&apos;s {feeLabel(feeBps)} forex fee on the official rate.</p>
          ) : null}
          {markup && markup.pct > 0.05 ? (
            <p className="mt-1 text-owe">Card markup {markup.pct}%: {formatMoney(markup.cost, trip.baseCurrency)} more than the official rate.</p>
          ) : null}
          <div className="mt-2 grid grid-cols-2 gap-2">
            <input className="field" inputMode="decimal" placeholder="Rate" value={rateOverride} onChange={(e) => setRateOverride(e.target.value.replace(/[^\d.]/g, ""))} aria-label="Exchange rate" />
            <input className="field" inputMode="decimal" placeholder={`Charged in ${trip.baseCurrency}`} value={charged} onChange={(e) => setCharged(e.target.value.replace(/[^\d.,]/g, ""))} aria-label={`Amount charged in ${trip.baseCurrency}`} />
          </div>
        </div>
      ) : null}

      <div className="keypad mb-4">
        {["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "back"].map((k) => (
          <button key={k} type="button" className="key" onClick={() => press(k)} aria-label={k === "back" ? "Delete digit" : k} disabled={k === "." && exp === 0}>
            {k === "back" ? <Delete size={22} className="mx-auto" /> : k}
          </button>
        ))}
      </div>

      <input className="field mb-3" placeholder={`What was it? (${categoryOf(category).label})`} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} aria-label="Description" />

      <div className="-mx-1 mb-3 flex gap-2 overflow-x-auto px-1 pb-1">
        {CATEGORIES.map((c) => (
          <button key={c.id} type="button" className="chip" aria-pressed={category === c.id} onClick={() => setCategory(c.id)}>
            <c.Icon size={15} /> {c.label}
          </button>
        ))}
      </div>

      <p className="label">Paid by</p>
      <div className="-mx-1 mb-3 flex gap-2 overflow-x-auto px-1 pb-1">
        {members.map((m) => (
          <button key={m.id} type="button" className="chip" aria-pressed={payer === m.id} onClick={() => {
            setPayer(m.id);
            // A card belongs to its owner: switching who paid drops a card that isn't theirs.
            if (wallet && wallet.holderMemberId !== m.id) { setWalletId(null); setPayMethod(null); }
          }}>
            <Avatar name={m.displayName} id={m.id} size={22} /> {m.isOwner ? "You" : m.displayName}
          </button>
        ))}
      </div>
      <p className="label">Paid with</p>
      <div className="-mx-1 mb-3 flex gap-2 overflow-x-auto px-1 pb-1">
        <button type="button" className="chip" aria-pressed={!walletId && payMethod === "cash"} onClick={() => { setWalletId(null); setPayMethod(payMethod === "cash" ? null : "cash"); }}>
          <Banknote size={16} /> Cash
        </button>
        <button type="button" className="chip" aria-pressed={!walletId && payMethod === "upi"} onClick={() => { setWalletId(null); setPayMethod(payMethod === "upi" ? null : "upi"); }}>
          <Smartphone size={16} /> UPI
        </button>
        {wallets.filter((w) => w.holderMemberId === payer).map((w) => (
          <button key={w.id} type="button" className="chip" aria-pressed={walletId === w.id} onClick={() => { setWalletId(w.id); setPayMethod("card"); }}>
            <CreditCard size={16} /> {w.name}{w.last4 ? ` ••${w.last4}` : ""}
          </button>
        ))}
      </div>

      {showItems ? (
        <ItemsEditor members={members.filter((m) => !m.deleted)} currency={currency} onCancel={() => setShowItems(false)}
          onApply={(total, byMember) => {
            setAmountStr(trimZeros(toDecimalString(total, currency)));
            setMode("exact");
            setExact(Object.fromEntries(Object.entries(byMember).map(([id, v]) => [id, trimZeros(toDecimalString(v, currency))])));
            setShowItems(false);
            setShowSplit(true);
          }} />
      ) : (
        <button type="button" className="mb-2 flex w-full items-center gap-2 rounded-xl border border-dashed border-line px-3 py-2 text-left text-[14px] text-brand" onClick={() => setShowItems(true)}>
          <ListChecks size={16} /> Split by items (who had what)
        </button>
      )}
      <button type="button" className="mb-2 flex w-full items-center justify-between rounded-xl border border-line px-3 py-2.5 text-left" onClick={() => setShowSplit((v) => !v)} aria-expanded={showSplit}>
        <span>
          <span className="block text-[13px] text-muted">Split</span>
          <span className="font-semibold">{splitLabel(mode, spec)}</span>
        </span>
        <span className="text-[13px] text-brand">{showSplit ? "Done" : "Change"}</span>
      </button>

      {showSplit ? (
        <div className="mb-3 space-y-3 rounded-xl border border-line p-3">
          <Segmented<SplitMode> label="Split type" value={mode} onChange={setMode} options={[{ value: "equal", label: "Equal" }, { value: "exact", label: "Exact" }, { value: "percent", label: "%" }, { value: "shares", label: "Shares" }]} />
          <ul className="space-y-2">
            {members.map((m) => {
              const share = preview?.shares[m.id];
              return (
                <li key={m.id} className="flex items-center gap-3">
                  <Avatar name={m.displayName} id={m.id} size={30} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px]">{m.isOwner ? "You" : m.displayName}</span>
                    {share ? <Money minor={share} currency={trip.baseCurrency} className="text-[12px] text-muted" /> : null}
                  </span>
                  {mode === "equal" ? (
                    <input type="checkbox" className="size-5 accent-[var(--brand)]" checked={equalIds.includes(m.id)} onChange={(e) => setEqualIds((ids) => (e.target.checked ? [...ids, m.id] : ids.filter((x) => x !== m.id)))} aria-label={`Include ${m.displayName}`} />
                  ) : mode === "exact" ? (
                    <input className="field w-28 text-right" inputMode="decimal" placeholder="0" value={exact[m.id] ?? ""} onChange={(e) => setExact((x) => ({ ...x, [m.id]: e.target.value.replace(/[^\d.]/g, "") }))} aria-label={`${m.displayName} amount`} />
                  ) : mode === "percent" ? (
                    <input className="field w-24 text-right" inputMode="decimal" placeholder="0" value={percent[m.id] ?? ""} onChange={(e) => setPercent((x) => ({ ...x, [m.id]: e.target.value.replace(/[^\d.]/g, "") }))} aria-label={`${m.displayName} percent`} />
                  ) : (
                    <span className="flex items-center gap-1">
                      <button type="button" className="grid size-8 place-items-center rounded-lg bg-sunken" onClick={() => setShares((x) => ({ ...x, [m.id]: Math.max(0, (x[m.id] ?? 0) - 1) }))} aria-label={`Fewer shares for ${m.displayName}`}><Minus size={15} /></button>
                      <span className="num w-6 text-center font-semibold">{shares[m.id] ?? 0}</span>
                      <button type="button" className="grid size-8 place-items-center rounded-lg bg-sunken" onClick={() => setShares((x) => ({ ...x, [m.id]: Math.min(1000, (x[m.id] ?? 0) + 1) }))} aria-label={`More shares for ${m.displayName}`}><Plus size={15} /></button>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
          <RemainingBar mode={mode} spec={spec} original={original} currency={currency} />
        </div>
      ) : null}
      {splitProblem && original > 0n && !showSplit ? <p className="mb-3 text-[13px] text-owe">{splitProblem}</p> : null}

      <div className="mb-3 grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="exp-date">Date</label>
          <input id="exp-date" className="field" type="date" value={date} onChange={(e) => setDate(e.target.value || todayLocal())} />
        </div>
        <div>
          <label className="label" htmlFor="exp-notes">Note</label>
          <input id="exp-notes" className="field" value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} placeholder="Optional" />
        </div>
      </div>

      {!expense ? <p className="text-[12px] text-muted">Tip: press and hold Save to add another straight away.</p> : null}

      {expense ? (
        <>
          {history && history.length > 1 ? (
            <div className="mt-4">
              <p className="label">What changed</p>
              <ol className="space-y-2 text-[13px]">
                {[...history].reverse().map((h, i, arr) => {
                  const prev = arr[i + 1]?.snapshot ?? null;
                  return (
                    <li key={h.id} className="rounded-lg bg-sunken px-3 py-2">
                      <span className="block text-[12px] text-muted">
                        {new Date(h.createdAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                      </span>
                      {describeExpenseChange(prev, h.snapshot, nameOf).map((line) => <span key={line} className="block">{line}</span>)}
                    </li>
                  );
                })}
              </ol>
            </div>
          ) : null}
          <p className="mt-3 text-[12px] text-muted">Paid by {nameOf(expense.payerMemberId)} · saved {new Date(expense.updatedAt).toLocaleString("en-IN")}</p>
          <button
            type="button"
            className="btn btn-danger mt-4 w-full"
            onClick={() => {
              void setExpenseDeleted(expense.id, true);
              toast(`Deleted ${expense.title}`, { label: "Undo", run: () => void setExpenseDeleted(expense.id, false) });
              onClose();
            }}
          >
            <Trash2 size={16} /> Delete expense
          </button>
        </>
      ) : null}
    </Sheet>
  );
}

/** "125000.5" → "1,25,000.5" while typing (Indian grouping for INR-style display). */
function groupDigits(v: string): string {
  const [whole, dec] = v.split(".");
  const grouped = whole ? Number(whole).toLocaleString("en-IN") : "0";
  return dec !== undefined ? `${grouped}.${dec}` : grouped;
}

const trimZeros = (v: string) => (v.includes(".") ? v.replace(/0+$/, "").replace(/\.$/, "") : v);

function splitLabel(mode: SplitMode, spec: SplitSpec): string {
  const n = spec.type === "equal" ? spec.members.length :
    spec.type === "exact" ? Object.keys(spec.amounts).length :
    spec.type === "percent" ? Object.keys(spec.bps).length : Object.keys(spec.shares).length;
  const people = `${n} ${n === 1 ? "person" : "people"}`;
  return mode === "equal" ? `Equally · ${people}` : mode === "exact" ? `Exact amounts · ${people}` : mode === "percent" ? `By percentage · ${people}` : `By shares · ${people}`;
}

function RemainingBar({ mode, spec, original, currency }: { mode: SplitMode; spec: SplitSpec; original: bigint; currency: string }) {
  if (mode === "exact" && spec.type === "exact") {
    const assigned = Object.values(spec.amounts).reduce((s, v) => s + BigInt(v), 0n);
    const left = original - assigned;
    const pct = original > 0n ? Math.min(100, Number((assigned * 100n) / (original || 1n))) : 0;
    return <Bar pct={pct} over={left < 0n} text={left === 0n ? "All assigned" : left > 0n ? `${formatMoney(left, currency)} left to assign` : `${formatMoney(-left, currency)} over`} />;
  }
  if (mode === "percent" && spec.type === "percent") {
    const total = Object.values(spec.bps).reduce((s, v) => s + v, 0);
    const left = 10000 - total;
    return <Bar pct={Math.min(100, total / 100)} over={left < 0} text={left === 0 ? "Adds up to 100%" : left > 0 ? `${(left / 100).toFixed(2)}% left` : `${(-left / 100).toFixed(2)}% over`} />;
  }
  return null;
}

function Bar({ pct, over, text }: { pct: number; over: boolean; text: string }) {
  return (
    <div>
      <div className="h-2 overflow-hidden rounded-full bg-sunken">
        <div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${pct}%`, background: over ? "var(--danger)" : "var(--brand)" }} />
      </div>
      <p className={`mt-1 text-[13px] ${over ? "text-danger" : "text-muted"}`}>{text}</p>
    </div>
  );
}

function CurrencyPicker({ value, base, onPick }: { value: string; base: string; onPick: (c: string) => void }) {
  const [q, setQ] = useState("");
  const list = COMMON_CURRENCIES.filter((c) => !q || c.code.includes(q.toUpperCase()) || c.name.toLowerCase().includes(q.toLowerCase()));
  const custom = q.length === 3 && isCurrencyCode(q.toUpperCase()) && !list.some((c) => c.code === q.toUpperCase());
  return (
    <div className="mb-3 rounded-xl border border-line p-2">
      <input className="field mb-2" placeholder="Search currency" value={q} onChange={(e) => setQ(e.target.value)} autoFocus aria-label="Search currency" />
      <div className="flex max-h-40 flex-wrap gap-2 overflow-y-auto">
        <button type="button" className="chip" aria-pressed={value === base} onClick={() => onPick(base)}>{base} · trip</button>
        {list.filter((c) => c.code !== base).map((c) => (
          <button key={c.code} type="button" className="chip" aria-pressed={value === c.code} onClick={() => onPick(c.code)} title={c.name}>{c.code}</button>
        ))}
        {custom ? <button type="button" className="chip" onClick={() => onPick(q.toUpperCase())}>Use {q.toUpperCase()}</button> : null}
      </div>
    </div>
  );
}
