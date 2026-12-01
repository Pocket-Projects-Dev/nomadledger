"use client";
import { useEffect, useMemo, useState } from "react";
import { CreditCard, Pencil, Plus } from "lucide-react";
import { deleteWallet, saveTopup, saveWallet, setTopupDeleted, todayLocal } from "@/lib/local/repo";
import { walletState } from "@/lib/ledger/wallets";
import type { LocalExpense, LocalMember, LocalTopup, LocalTrip, LocalWallet } from "@/lib/local/types";
import { COMMON_CURRENCIES } from "@/lib/money/currencies";
import { formatMoney, parseAmount, toDecimalString } from "@/lib/money/money";
import { effectiveBps, feeLabel } from "@/lib/fx/fee";
import { Avatar, Money, Segmented, Sheet, haptic, toast, useSubmit } from "./ui";

const KIND_LABEL = { debit: "Debit", credit: "Credit", forex: "Forex" } as const;
const cardLabel = (w: LocalWallet) => `${KIND_LABEL[w.kind ?? "debit"]}${w.last4 ? ` ••${w.last4}` : ""}${w.fxFeeBps ? ` · ${feeLabel(w.fxFeeBps)} forex fee` : ""}`;

const trimZeros = (v: string) => (v.includes(".") ? v.replace(/\.?0+$/, "") : v);

/**
 * Pooled money on a card one person holds. Top-ups from others are money given to the holder;
 * spends paid with the card are expenses paid by the holder. The usual balances do the rest.
 */
export function CardPanel({ trip, members, allMembers, wallets, topups, expenses }: {
  trip: LocalTrip; members: LocalMember[]; allMembers: LocalMember[]; wallets: LocalWallet[]; topups: LocalTopup[]; expenses: LocalExpense[];
}) {
  const [editWallet, setEditWallet] = useState<LocalWallet | null | undefined>(undefined);
  const [topup, setTopup] = useState<{ wallet: LocalWallet; row: LocalTopup | null } | null>(null);
  const live = wallets.filter((w) => !w.deleted);
  const nameOf = (id: string) => {
    const m = allMembers.find((x) => x.id === id);
    return m?.isOwner ? "You" : m?.displayName ?? "Someone";
  };

  return (
    <section aria-label="Shared card" className="space-y-3">
      {live.length === 0 ? (
        <button className="card flex w-full items-center gap-3 p-3 text-left" onClick={() => setEditWallet(null)}>
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sunken text-muted"><CreditCard size={18} /></span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">Add a card</span>
            <span className="block text-[13px] text-muted">Debit, credit or forex. Pick it when you log a spend; pooled cards track top-ups too.</span>
          </span>
          <Plus size={18} className="text-brand" />
        </button>
      ) : (
        live.map((w) => (
          <WalletCard key={w.id} trip={trip} wallet={w} topups={topups} expenses={expenses} nameOf={nameOf}
            onEdit={() => setEditWallet(w)} onTopup={(row) => setTopup({ wallet: w, row })} />
        ))
      )}
      {live.length > 0 ? (
        <button className="text-[13px] text-brand" onClick={() => setEditWallet(null)}>+ Add a card</button>
      ) : null}

      <WalletSheet open={editWallet !== undefined} onClose={() => setEditWallet(undefined)} trip={trip} members={members}
        wallet={editWallet ?? null} hasTopups={!!editWallet && topups.some((t) => !t.deleted && t.walletId === editWallet.id)} />
      <TopupSheet open={!!topup} onClose={() => setTopup(null)} trip={trip} members={members} wallet={topup?.wallet ?? null} topup={topup?.row ?? null} />
    </section>
  );
}

function WalletCard({ trip, wallet, topups, expenses, nameOf, onEdit, onTopup }: {
  trip: LocalTrip; wallet: LocalWallet; topups: LocalTopup[]; expenses: LocalExpense[]; nameOf: (id: string) => string;
  onEdit: () => void; onTopup: (row: LocalTopup | null) => void;
}) {
  const base = trip.baseCurrency;
  const st = useMemo(() => walletState(wallet, topups, expenses, base), [wallet, topups, expenses, base]);
  const tops = topups.filter((t) => !t.deleted && t.walletId === wallet.id).sort((a, b) => (a.localDate === b.localDate ? (a.createdAt < b.createdAt ? 1 : -1) : a.localDate < b.localDate ? 1 : -1));
  const usedPct = st.toppedUp > 0n ? Math.min(100, Number((st.spent * 1000n) / st.toppedUp) / 10) : 0;
  const low = st.toppedUp > 0n && st.left >= 0n && st.left * 5n < st.toppedUp; // under 20% left

  return (
    <div className="card p-4">
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--brand-soft)] text-brand"><CreditCard size={18} /></span>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{wallet.name}</p>
          <p className="text-[13px] text-muted">{cardLabel(wallet)} · {nameOf(wallet.holderMemberId).replace(/^You$/, "yours").replace(/^(?!yours$)(.*)$/, "$1's")} · {wallet.currency}</p>
        </div>
        <button className="grid size-8 place-items-center rounded-full border border-line" onClick={onEdit} aria-label={`Edit ${wallet.name}`}><Pencil size={14} /></button>
      </div>

      {st.toppedUp === 0n ? (
        <div className="mt-3">
          <p className="text-[13px] text-muted">Spent on this card</p>
          <p className="display num text-[28px] font-extrabold">{formatMoney(st.spent, base)}</p>
          <p className="text-[13px] text-muted">{st.spendCount} {st.spendCount === 1 ? "spend" : "spends"}{wallet.kind === "credit" ? " · settle the bill with your bank as usual" : ""}</p>
          {wallet.kind !== "credit" ? (
            <button className="btn btn-quiet mt-3 w-full" onClick={() => onTopup(null)}><Plus size={17} /> Add a top-up</button>
          ) : null}
        </div>
      ) : (<>
      <div className="mt-3">
        <p className="text-[13px] text-muted">{st.left < 0n ? "Spent more than was put in" : "Left on the card"}</p>
        <p className={`display num text-[28px] font-extrabold ${st.left < 0n ? "text-owe" : ""}`}>
          {formatMoney(st.left < 0n ? -st.left : st.left, base)}
        </p>
        {st.leftInCard !== null && st.left >= 0n ? (
          <p className="text-[13px] text-muted">
            ≈ {formatMoney(st.leftInCard, wallet.currency)} at your load rate (1 {wallet.currency} = {new Intl.NumberFormat("en-IN", { style: "currency", currency: base, maximumFractionDigits: 2 }).format(Number(st.cardRate))})
          </p>
        ) : null}
      </div>

      <div className={`meter mt-3 ${st.left < 0n ? "is-over" : low ? "is-tight" : ""}`} role="meter" aria-label="Card money used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(usedPct)}>
        <span style={{ width: `${usedPct}%` }} />
      </div>
      <p className="mt-1.5 text-[13px] text-muted">
        <Money minor={st.toppedUp} currency={base} /> put in · <Money minor={st.spent} currency={base} /> spent in {st.spendCount} {st.spendCount === 1 ? "spend" : "spends"}
        {low ? <span className="text-owe"> · running low</span> : null}
      </p>

      {st.byMember.length > 0 ? (
        <div className="mt-3 flex flex-wrap gap-2">
          {st.byMember.map((p) => (
            <span key={p.memberId} className="chip text-[13px]" aria-label={`${nameOf(p.memberId)} put in ${formatMoney(p.amount, base)}`}>
              <Avatar name={nameOf(p.memberId)} id={p.memberId} size={20} /> {nameOf(p.memberId)} · <Money minor={p.amount} currency={base} />
            </span>
          ))}
        </div>
      ) : null}

      {wallet.kind !== "credit" ? <button className="btn btn-primary mt-4 w-full" onClick={() => onTopup(null)}><Plus size={17} /> Add a top-up</button> : null}

      {tops.length > 0 ? (
        <ul className="mt-3 divide-y divide-[var(--border)] text-[14px]">
          {tops.slice(0, 6).map((t) => (
            <li key={t.id}>
              <button className="flex w-full items-center justify-between gap-3 py-2 text-left" onClick={() => onTopup(t)}>
                <span className="min-w-0 truncate">
                  {nameOf(t.memberId)} <span className="text-muted">· {new Date(`${t.localDate}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}{t.note ? ` · ${t.note}` : ""}</span>
                </span>
                <span className="num shrink-0 text-right">
                  <Money minor={t.amount} currency={base} />
                  {t.loadedAmount && wallet.currency !== base ? <span className="block text-[12px] text-muted">{formatMoney(BigInt(t.loadedAmount), wallet.currency)}</span> : null}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-[13px] text-muted">
          When someone puts money on the card, add it here. Their top-ups count as money given to {nameOf(wallet.holderMemberId).replace(/^You$/, "you")}, so balances stay right.
        </p>
      )}
      </>)}
    </div>
  );
}

function WalletSheet({ open, onClose, trip, members, wallet, hasTopups }: {
  open: boolean; onClose: () => void; trip: LocalTrip; members: LocalMember[]; wallet: LocalWallet | null; hasTopups: boolean;
}) {
  const owner = members.find((m) => m.isOwner) ?? members[0];
  const [name, setName] = useState("");
  const [holder, setHolder] = useState("");
  const [currency, setCurrency] = useState(trip.baseCurrency);
  const [kind, setKind] = useState<"debit" | "credit" | "forex">("debit");
  const [last4, setLast4] = useState("");
  const [fee, setFee] = useState("");
  const [gst, setGst] = useState(false);
  const [busy, submit] = useSubmit();

  useEffect(() => {
    if (!open) return;
    setKind(wallet?.kind ?? "debit");
    setLast4(wallet?.last4 ?? "");
    setFee(wallet?.fxFeeBps ? String(wallet.fxFeeBps / 100) : "");
    setGst(false);
    setName(wallet?.name ?? "");
    setHolder(wallet?.holderMemberId ?? owner?.id ?? "");
    setCurrency(wallet?.currency ?? trip.baseCurrency);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = () => submit(async () => {
    await saveWallet({
      id: wallet?.id, tripId: trip.id, name: name.trim() || `${KIND_LABEL[kind]} card`, holderMemberId: holder, currency, kind, last4: last4 || null,
      fxFeeBps: fee.trim() ? effectiveBps(fee, gst) : null,
    });
    toast(wallet ? "Card saved" : kind === "credit" ? "Card added. Pick it under “Paid with” when you log a spend." : "Card added. Pick it under “Paid with”, and add top-ups if friends chip in.");
    onClose();
  });
  async function remove() {
    if (!wallet) return;
    if (await deleteWallet(wallet.id)) { toast("Card removed"); onClose(); }
    else toast("This card has top-ups or spends. Delete those first.");
  }

  return (
    <Sheet open={open} onClose={onClose} title={wallet ? "Edit card" : "Shared card"}
      footer={<button className="btn btn-primary w-full" disabled={!holder || busy || (last4.length > 0 && last4.length !== 4) || (fee.trim() !== "" && effectiveBps(fee, gst) === null)} onClick={() => void save()}>{wallet ? "Save" : "Add card"}</button>}>
      <div className="mb-4">
        <Segmented<"debit" | "credit" | "forex"> label="Card type" value={kind} onChange={(v) => { if (!hasTopups) setKind(v); }}
          options={[{ value: "debit", label: "Debit" }, { value: "credit", label: "Credit" }, { value: "forex", label: "Forex" }]} />
      </div>
      <label className="label" htmlFor="w-name">Name</label>
      <input id="w-name" className="field" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === "credit" ? "HDFC Regalia" : kind === "forex" ? "Niyo Global" : "Travel debit card"} />
      <label className="label mt-4" htmlFor="w-last4">Last 4 digits (optional)</label>
      <input id="w-last4" className="field num" inputMode="numeric" autoComplete="off" maxLength={4} value={last4}
        onChange={(e) => setLast4(e.target.value.replace(/\D/g, "").slice(0, 4))} placeholder="4417" />
      <p className="mt-1 text-[13px] text-muted">Only the last 4, to tell your cards apart. Never enter the full number, expiry or CVV: NomadLedger doesn&apos;t store them.</p>
      <label className="label mt-4" htmlFor="w-fee">Forex fee on foreign spends (%)</label>
      <input id="w-fee" className="field num" inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value.replace(/[^\d.]/g, ""))}
        placeholder={kind === "forex" ? "0" : "3.5"} />
      <label className="mt-2 flex items-center gap-2 text-[14px]">
        <input type="checkbox" className="size-5 accent-[var(--brand)]" checked={gst} onChange={(e) => setGst(e.target.checked)} />
        Add 18% GST on the fee (Indian cards)
      </label>
      <p className="mt-1 text-[13px] text-muted">
        {fee.trim() && effectiveBps(fee, gst) !== null
          ? `Foreign spends on this card will use the official rate + ${feeLabel(effectiveBps(fee, gst)!)}.`
          : "Most Indian debit and credit cards charge 2–3.5% plus GST abroad; forex cards usually 0. Check your card's fee schedule."}
      </p>
      <label className="label mt-4" htmlFor="w-holder">Whose card</label>
      <select id="w-holder" className="field" value={holder} disabled={hasTopups} onChange={(e) => setHolder(e.target.value)}>
        {members.map((m) => <option key={m.id} value={m.id}>{m.isOwner ? "You" : m.displayName}</option>)}
      </select>
      <label className="label mt-4" htmlFor="w-cur">Card currency</label>
      <select id="w-cur" className="field" value={currency} disabled={hasTopups} onChange={(e) => setCurrency(e.target.value)}>
        {COMMON_CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}
      </select>
      <p className="mt-1 text-[13px] text-muted">
        {hasTopups ? "Owner, type and currency are fixed once money is on the card." : kind === "credit"
          ? "Spends on it count as paid by its owner. Credit cards aren't topped up."
          : `Spends on it count as paid by its owner. If friends put money on it, add their top-ups and balances stay right. For a multi-currency card, pick the currency you load most.`}
      </p>
      {wallet ? <button className="btn btn-danger mt-6 w-full" onClick={() => void remove()}>Remove card</button> : null}
    </Sheet>
  );
}

function TopupSheet({ open, onClose, trip, members, wallet, topup }: {
  open: boolean; onClose: () => void; trip: LocalTrip; members: LocalMember[]; wallet: LocalWallet | null; topup: LocalTopup | null;
}) {
  const base = trip.baseCurrency;
  const [who, setWho] = useState("");
  const [amount, setAmount] = useState("");
  const [loaded, setLoaded] = useState("");
  const [date, setDate] = useState(todayLocal());
  const [note, setNote] = useState("");
  const [busy, submit] = useSubmit();
  const foreignCard = !!wallet && wallet.currency !== base;

  useEffect(() => {
    if (!open || !wallet) return;
    setWho(topup?.memberId ?? members.find((m) => !m.isOwner)?.id ?? members[0]?.id ?? "");
    setAmount(topup ? trimZeros(toDecimalString(BigInt(topup.amount), base)) : "");
    setLoaded(topup?.loadedAmount ? trimZeros(toDecimalString(BigInt(topup.loadedAmount), wallet.currency)) : "");
    setDate(topup?.localDate ?? todayLocal());
    setNote(topup?.note ?? "");
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!wallet) return null;
  const minor = amount.trim() ? parseAmount(amount, base) : null;
  const loadedMinor = loaded.trim() ? parseAmount(loaded, wallet.currency) : null;
  const ok = !!who && minor !== null && minor > 0n && (!loaded.trim() || (loadedMinor !== null && loadedMinor > 0n));
  const holderName = (() => { const h = members.find((m) => m.id === wallet.holderMemberId); return h?.isOwner ? "you" : h?.displayName ?? "the holder"; })();
  const fromHolder = who === wallet.holderMemberId;

  const save = () => submit(async () => {
    if (!ok || minor === null) return;
    await saveTopup({
      id: topup?.id, tripId: trip.id, walletId: wallet.id, memberId: who, amount: minor.toString(),
      loadedAmount: foreignCard && loadedMinor ? loadedMinor.toString() : null, localDate: date, note: note || null,
    });
    haptic(15);
    toast(topup ? "Top-up saved" : `Added ${formatMoney(minor, base)} to ${wallet.name}`);
    onClose();
  });
  function remove() {
    if (!topup) return;
    void setTopupDeleted(topup.id, true);
    toast("Top-up deleted", { label: "Undo", run: () => void setTopupDeleted(topup.id, false) });
    onClose();
  }

  return (
    <Sheet open={open} onClose={onClose} title={topup ? "Edit top-up" : `Top up ${wallet.name}`}
      footer={<button className="btn btn-primary w-full" disabled={!ok || busy} onClick={() => void save()}>{topup ? "Save" : "Add top-up"}</button>}>
      <p className="label">Who put the money in</p>
      <div className="-mx-1 mb-1 flex gap-2 overflow-x-auto px-1 pb-1">
        {members.map((m) => (
          <button key={m.id} type="button" className="chip" aria-pressed={who === m.id} onClick={() => setWho(m.id)}>
            <Avatar name={m.displayName} id={m.id} size={22} /> {m.isOwner ? "You" : m.displayName}
          </button>
        ))}
      </div>
      <p className="mb-4 text-[13px] text-muted">
        {fromHolder ? `${holderName === "you" ? "Your" : `${holderName}'s`} own money: it adds to the card but nobody owes anything for it.` : `Counts as money given to ${holderName}.`}
      </p>
      <label className="label" htmlFor="t-amt">Amount they paid ({base})</label>
      <input id="t-amt" className="field num" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ""))} placeholder="10000" />
      {foreignCard ? (
        <>
          <label className="label mt-4" htmlFor="t-loaded">Arrived on the card ({wallet.currency}, optional)</label>
          <input id="t-loaded" className="field num" inputMode="decimal" value={loaded} onChange={(e) => setLoaded(e.target.value.replace(/[^\d.,]/g, ""))} placeholder="From the card app" />
          <p className="mt-1 text-[13px] text-muted">With this, spends in {wallet.currency} use your real load rate instead of the market rate.</p>
        </>
      ) : null}
      <div className="mt-4 grid grid-cols-2 gap-3">
        <div><label className="label" htmlFor="t-date">Date</label><input id="t-date" className="field" type="date" value={date} onChange={(e) => setDate(e.target.value || todayLocal())} /></div>
        <div><label className="label" htmlFor="t-note">Note</label><input id="t-note" className="field" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" /></div>
      </div>
      {topup ? <button className="btn btn-danger mt-6 w-full" onClick={remove}>Delete top-up</button> : null}
    </Sheet>
  );
}
