"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ChevronLeft, CloudOff, Pencil, Plus, Search, X } from "lucide-react";
import { getDb, getMeta, setMeta } from "@/lib/local/db";
import { duplicateExpense, refreshRates, setExpenseDeleted, todayLocal, updateTrip } from "@/lib/local/repo";
import { summarise } from "@/lib/ledger/summary";
import { couplesKey, partnersOf, type Couple } from "@/lib/couples";
import { prefetchRates } from "@/lib/fx/client";
import type { LocalExpense, LocalTrip } from "@/lib/local/types";
import { COMMON_CURRENCIES } from "@/lib/money/currencies";
import { parseAmount, toDecimalString } from "@/lib/money/money";
import { Empty, Money, RollingMoney, Segmented, Sheet, amountSizeClass, haptic, spokenMoney, toast, useOnline, useSubmit } from "./ui";
import { ExpenseSheet } from "./ExpenseSheet";
import { BalancesPanel } from "./BalancesPanel";
import { PeoplePanel } from "./PeoplePanel";
import { InsightsPanel } from "./InsightsPanel";
import { CardPanel } from "./CardPanel";
import { PlanPanel } from "./PlanPanel";
import { topupTransfers, walletState } from "@/lib/ledger/wallets";
import { CreditCard, FileInput, Image as ImageIcon, Lock, MoreHorizontal, Unlock } from "lucide-react";
import { QuickAdd } from "./QuickAdd";
import { CloseTripSheet, SettleBoard } from "./CloseTrip";
import { ImportSheet } from "./ImportSheet";
import { SummarySheet } from "./SummarySheet";
import { CATEGORIES, categoryOf } from "./categories";
import { navigate } from "./nav";
import { CheckinCard, RecapSheet } from "./V14Bits";
import { FriendRequestsBanner } from "./FriendRequests";
import { daySummaries } from "@/lib/checkin";
import { recap } from "@/lib/recap";
import { Sparkles } from "lucide-react";
import { asViewer, meOf, ownsTrip } from "@/lib/organisers";
import { TripRoleContext, useAccount, useTripRole, type TripRole } from "./TripRole";

type Tab = "expenses" | "plan" | "balances" | "insights" | "people";

const isTyping = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
};

export function TripView({ tripId }: { tripId: string }) {
  const account = useAccount();
  const lostNotice = useLiveQuery(async () => (await getDb().meta.get("lostNotice"))?.value as { text: string; at: number; tripIds?: string[]; kind?: "removed" | "deleted" } | undefined, []);
  const raw = useLiveQuery(async () => {
    const db = getDb();
    const [trip, members, expenses, settlements, pendingKeys, claims, wallets, topups, planItems, planChecks] = await Promise.all([
      db.trips.get(tripId),
      db.members.where("tripId").equals(tripId).toArray(),
      db.expenses.where("tripId").equals(tripId).toArray(),
      db.settlements.where("tripId").equals(tripId).toArray(),
      db.outbox.where("tripId").equals(tripId).primaryKeys(),
      db.claims.where("tripId").equals(tripId).toArray(),
      db.wallets.where("tripId").equals(tripId).toArray(),
      db.topups.where("tripId").equals(tripId).toArray(),
      db.planItems.where("tripId").equals(tripId).toArray(),
      db.planChecks.where("tripId").equals(tripId).toArray(),
    ]);
    return { trip, members, expenses, settlements, claims, wallets, topups, planItems, planChecks, pending: new Set(pendingKeys as string[]) };
  }, [tripId]);

  // v15: "you" is the signed-in person's member (the owner's, or the organiser's). Everything below
  // sees members through asViewer, so every "You" label and "paid by me" default follows.
  const role = useMemo<TripRole>(() => {
    const meId = raw?.trip ? meOf(raw.trip, raw.members, account.userId, account.organisers) : null;
    return { userId: account.userId, isTripOwner: ownsTrip(raw?.trip, account.userId), meId, f8: account.f8, organisers: account.organisers.filter((o) => o.tripId === tripId) };
  }, [raw, account, tripId]);
  const data = useMemo(() => (raw ? { ...raw, members: asViewer(raw.members, role.meId) } : raw), [raw, role.meId]);

  const online = useOnline();
  const [tab, setTab] = useState<Tab>(() => (typeof window !== "undefined" && /^#\/?trip\/[^/]+\/(plan|docs)/.test(window.location.hash) ? "plan" : "expenses"));
  const [editing, setEditing] = useState<LocalExpense | null | undefined>(undefined); // undefined = closed, null = new
  const [editTrip, setEditTrip] = useState(false);
  const [sheet, setSheet] = useState<null | "menu" | "close" | "import" | "wrapped" | "recap">(null);
  const [celebrate, setCelebrate] = useState(false);
  const [query, setQuery] = useState("");
  const [cat, setCat] = useState<string | null>(null);
  const [refreshing, refresh] = useSubmit();
  const searchRef = useRef<HTMLInputElement>(null);

  const members = useMemo(() => (data?.members ?? []).filter((m) => !m.deleted), [data]);
  const days = useMemo(() => daySummaries(data?.expenses ?? []), [data?.expenses]);
  const tripRecap = useMemo(() => (data?.trip ? recap(data.trip, data.members, data.expenses, data.planItems, data.planChecks, todayLocal()) : null), [data]);
  // Couples settle with each other first (v20). Kept on the phone so the plan is the same offline.
  const couples = useLiveQuery(() => getMeta<Couple[]>(couplesKey(tripId)), [tripId]);
  useEffect(() => {
    if (!online) return;
    let live = true;
    fetch(`/api/couples?trip=${tripId}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (live && j?.enabled === true && Array.isArray(j.couples)) void setMeta(couplesKey(tripId), j.couples); })
      .catch(() => {});
    return () => { live = false; };
  }, [online, tripId]);
  const partners = useMemo(() => partnersOf(couples ?? []), [couples]);
  const summary = useMemo(() => {
    if (!data?.trip) return null;
    return summarise(data.trip, data.members, data.expenses, data.settlements, topupTransfers(data.topups, data.wallets), partners);
  }, [data, partners]);

  // Warm the rate cache for this trip's currencies while there's signal.
  useEffect(() => {
    if (!data?.trip) return;
    const currencies = data.expenses.map((e) => e.originalCurrency);
    void prefetchRates(data.trip.baseCurrency, currencies, todayLocal());
  }, [data?.trip?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Celebrate once per trip, the first time every balance reaches zero. The stamp itself stays.
  useEffect(() => {
    if (!summary?.settled) return;
    void (async () => {
      const key = `celebrated:${tripId}`;
      if (!(await getMeta<boolean>(key))) {
        setCelebrate(true);
        haptic(30);
        await setMeta(key, true);
      }
    })();
  }, [summary?.settled, tripId]);

  // Keyboard: N adds an expense, / jumps to search (desktop).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e.target) || editing !== undefined || editTrip) return;
      if (document.querySelector('[role="dialog"]')) return;
      if (e.key === "n" || e.key === "N") { e.preventDefault(); setEditing(null); }
      else if (e.key === "/") { e.preventDefault(); setTab("expenses"); setTimeout(() => searchRef.current?.focus(), 0); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing, editTrip]);

  if (!data || !account.ready) return null;
  if (!data.trip || data.trip.deleted) {
    // Removed as organiser (v15): say so, instead of "deleted on another device".
    const lost = lostNotice && lostNotice.tripIds?.includes(tripId) && Date.now() - lostNotice.at < 86_400_000 ? lostNotice : null;
    return lost
      ? <Empty title={lost.kind === "deleted" ? "This trip was deleted" : "You're no longer an organiser"} body={lost.text} action={<button className="btn btn-quiet" onClick={() => navigate("/")}>Back to trips</button>} />
      : <Empty title="Trip not found" body="It may have been deleted on another device." action={<button className="btn btn-quiet" onClick={() => navigate("/")}>Back to trips</button>} />;
  }
  const trip = data.trip;
  const s = summary!;
  const live = data.expenses.filter((e) => !e.deleted).sort((a, b) => (a.localDate === b.localDate ? (a.createdAt < b.createdAt ? 1 : -1) : a.localDate < b.localDate ? 1 : -1));
  const nameOf = (id: string) => {
    const m = data.members.find((x) => x.id === id);
    return m?.isOwner ? "You" : m?.displayName ?? "Someone";
  };
  const liveWallets = data.wallets.filter((w) => !w.deleted);
  const payerLabel = (e: LocalExpense) => {
    const who = nameOf(e.payerMemberId);
    const card = e.walletId ? data.wallets.find((w) => w.id === e.walletId) : undefined;
    if (card) return `${who} paid with ${card.name}${card.last4 ? ` ••${card.last4}` : ""}`;
    if (e.payMethod === "cash") return `${who} paid cash`;
    if (e.payMethod === "upi") return `${who} paid by UPI`;
    return `${who} paid`;
  };
  const provisional = live.filter((e) => e.fxMethod === "provisional").length;
  const toConfirm = data.claims.filter((c) => c.status === "pending");

  const q = query.trim().toLowerCase();
  const shown = live.filter((e) =>
    (!cat || e.category === cat) &&
    (!q || e.title.toLowerCase().includes(q) || (e.notes ?? "").toLowerCase().includes(q) || nameOf(e.payerMemberId).toLowerCase().includes(q) || e.originalCurrency.toLowerCase() === q),
  );
  const filtered = !!q || !!cat;
  const usedCategories = CATEGORIES.filter((c) => live.some((e) => e.category === c.id));

  const updateRates = () => refresh(async () => {
    const r = await refreshRates(trip.id);
    if (r.updated === 0 && r.failed > 0) toast("Couldn't reach the rate service. Try again in a bit.");
    else toast(`Updated ${r.updated} ${r.updated === 1 ? "rate" : "rates"}. Balances recalculated.`);
  });

  return (
    <TripRoleContext.Provider value={role}>
    <main className="px-4">
      <div className="mb-3 flex items-center gap-2">
        <button className="grid size-9 place-items-center rounded-full border border-line bg-card" onClick={() => navigate("/")} aria-label="Back to trips">
          <ChevronLeft size={19} />
        </button>
        <h1 className="display min-w-0 flex-1 truncate text-[22px] font-extrabold">
          <span aria-hidden className="mr-1.5">{trip.emoji}</span>{trip.name}
        </h1>
        <button className="grid size-9 place-items-center rounded-full border border-line bg-card" onClick={() => setSheet("menu")} aria-label="Trip options">
          <MoreHorizontal size={18} />
        </button>
      </div>

      <section className="pass mb-4" aria-label="Your balance">
        <div className="pass-main">
          <p className="pass-kicker">{s.ownerBalance > 0n ? "You're owed" : s.ownerBalance < 0n ? "You owe" : "All square"}</p>
          <RollingMoney minor={s.ownerBalance < 0n ? -s.ownerBalance : s.ownerBalance} currency={trip.baseCurrency} className={`pass-amount block ${amountSizeClass(s.ownerBalance, trip.baseCurrency)}`} />
          <p className="pass-kicker mt-2">{trip.closedAt ? "Closed · settling up" : dateRange(trip)}</p>
        </div>
        <div className="pass-stub">
          <span className="pass-kicker">Spent</span>
          <RollingMoney minor={s.totalSpent} currency={trip.baseCurrency} short className="display text-[17px] font-bold" />
          <span className="pass-kicker mt-2">{live.length} {live.length === 1 ? "expense" : "expenses"}</span>
        </div>
        {s.settled ? <span className={`stamp ${celebrate ? "" : "stamp-static"}`} aria-label="Trip settled">Settled</span> : null}
      </section>

      <div className="mb-4">
        <Segmented<Tab>
          label="Trip sections"
          value={tab}
          onChange={setTab}
          options={[
            { value: "expenses", label: "Expenses" },
            { value: "plan", label: "Plan" },
            { value: "balances", label: toConfirm.length ? `Balances ${toConfirm.length}` : "Balances" },
            { value: "insights", label: "Insights" },
            { value: "people", label: "People" },
          ]}
        />
      </div>

      {tab === "expenses" ? (
        <>
          {trip.closedAt ? <SettleBoard trip={trip} members={data.members} summary={s} claims={toConfirm} /> : (
            <QuickAdd trip={trip} members={members} wallets={liveWallets} topups={data.topups} expenses={data.expenses} lastCurrency={live[0]?.originalCurrency} />
          )}
          {!trip.closedAt && (members.length <= 1 || live.length === 0) ? (
            <section className="card mb-4 p-4" aria-label="Getting started">
              <p className="mb-2 font-semibold">Set up {trip.name}</p>
              <ol className="space-y-2 text-[14px]">
                <li><button className={members.length > 1 ? "text-muted line-through" : "text-brand"} onClick={() => setTab("people")}>1. Add the people coming</button></li>
                <li><button className={liveWallets.length ? "text-muted line-through" : "text-brand"} onClick={() => setTab("balances")}>2. Pooling money on a card? Set it up</button></li>
                <li className={live.length ? "text-muted line-through" : ""}>3. Log the first expense: type <em>dinner 2400 all</em> above, or tap +</li>
              </ol>
            </section>
          ) : null}
          {!trip.closedAt ? <CheckinCard days={days} currency={trip.baseCurrency} /> : null}
          <FriendRequestsBanner trip={trip} members={members} allMembers={data.members} wallets={liveWallets} topups={data.topups} expenses={data.expenses} lastExpense={live[0] ?? null} online={online} />
          {liveWallets.filter((w) => data.topups.some((t) => !t.deleted && t.walletId === w.id)).map((w) => {
            const st = walletState(w, data.topups, data.expenses, trip.baseCurrency);
            return (
              <button key={w.id} className="mb-3 flex w-full items-center gap-3 rounded-xl border border-line bg-card p-3 text-left text-[14px]" onClick={() => setTab("balances")}>
                <CreditCard size={17} className="shrink-0 text-brand" />
                <span className="min-w-0 flex-1 truncate">{w.name}</span>
                <span className={`num font-semibold ${st.left < 0n ? "text-owe" : ""}`}>
                  <Money minor={st.left < 0n ? -st.left : st.left} currency={trip.baseCurrency} /> {st.left < 0n ? "over" : "left"}
                </span>
              </button>
            );
          })}
          {toConfirm.length > 0 ? (
            <button className="mb-3 flex w-full items-center gap-3 rounded-xl border border-[var(--accent)] bg-card p-3 text-left text-[14px]" onClick={() => setTab("balances")}>
              <span className="flex-1">{toConfirm.length === 1 ? "A friend says they've paid. Confirm it?" : `${toConfirm.length} friends say they've paid. Confirm them?`}</span>
              <span className="font-semibold text-brand">Review</span>
            </button>
          ) : null}
          {provisional > 0 ? (
            <div className="mb-3 flex items-center gap-3 rounded-xl border border-line bg-card p-3 text-[14px]">
              <p className="flex-1">
                {provisional} {provisional === 1 ? "expense uses" : "expenses use"} a rate saved offline.
                {online ? "" : " Update it once you have signal."}
              </p>
              {online ? (
                <button className="btn btn-quiet min-h-[38px] shrink-0 px-3 text-[14px]" disabled={refreshing} onClick={() => void updateRates()}>
                  {refreshing ? "Updating…" : "Use official rates"}
                </button>
              ) : null}
            </div>
          ) : null}

          {live.length === 0 ? (
            <Empty title="Log the first one" body="Tap + to add an expense. It saves instantly, even with no signal." />
          ) : (
            <>
              {live.length > 4 ? (
                <div className="mb-3 space-y-2">
                  <div className="field-icon">
                    <Search size={16} />
                    <input ref={searchRef} className="field" type="search" placeholder="Search expenses" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search expenses" enterKeyHint="search" />
                  </div>
                  {usedCategories.length > 1 ? (
                    <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
                      {usedCategories.map((c) => (
                        <button key={c.id} type="button" className="chip" aria-pressed={cat === c.id} onClick={() => setCat(cat === c.id ? null : c.id)}>
                          <c.Icon size={15} /> {c.label}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
              {filtered ? (
                <div className="mb-3 flex items-center justify-between px-1 text-[13px] text-muted">
                  <span>
                    {shown.length} {shown.length === 1 ? "match" : "matches"} · <Money minor={shown.reduce((x, e) => x + BigInt(e.baseAmount), 0n)} currency={trip.baseCurrency} />
                  </span>
                  <button className="flex items-center gap-1 text-brand" onClick={() => { setQuery(""); setCat(null); }}><X size={14} /> Clear</button>
                </div>
              ) : null}
              {shown.length === 0 ? (
                <Empty title="Nothing matches" body="Try another word, or clear the filter." />
              ) : (
                <ExpenseList expenses={shown} trip={trip} pending={data.pending} payerOf={payerLabel} onOpen={(e) => setEditing(e)} />
              )}
            </>
          )}
        </>
      ) : tab === "plan" ? (
        <PlanPanel trip={trip} members={members} items={data.planItems} checks={data.planChecks} />
      ) : tab === "balances" ? (
        <div className="space-y-6">
          <CardPanel trip={trip} members={members} allMembers={data.members} wallets={data.wallets} topups={data.topups} expenses={data.expenses} />
          <BalancesPanel trip={trip} members={members} allMembers={data.members} settlements={data.settlements} claims={toConfirm} summary={s} />
        </div>
      ) : tab === "insights" ? (
        <>
        <button className="mb-4 flex w-full items-center gap-3 rounded-xl border border-line bg-card p-3 text-left" onClick={() => setSheet("recap")}>
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sunken text-brand"><Sparkles size={18} /></span>
          <span className="min-w-0 flex-1"><span className="block font-semibold">Trip recap</span><span className="block text-[13px] text-muted">Totals, biggest spend, places ticked off. Share it as a picture.</span></span>
        </button>
        <InsightsPanel trip={trip} members={data.members} expenses={data.expenses} settlements={data.settlements} wallets={data.wallets} topups={data.topups} summary={s} onEditTrip={() => setEditTrip(true)} />
        </>
      ) : (
        <PeoplePanel trip={trip} members={members} balances={s.balances} pending={data.pending} />
      )}

      <button className="fab" aria-label="Add expense" onClick={() => {
        if (trip.closedAt) {
          if (window.confirm("This trip is closed. Reopen it to add expenses?")) void updateTrip(trip.id, { closedAt: null });
          return;
        }
        haptic(); setEditing(null);
      }}>
        <Plus size={28} strokeWidth={2.4} />
      </button>

      <ExpenseSheet
        open={editing !== undefined}
        onClose={() => setEditing(undefined)}
        trip={trip}
        members={members}
        allMembers={data.members}
        expense={editing ?? null}
        lastExpense={live[0] ?? null}
        wallets={liveWallets}
        topups={data.topups}
        expenses={data.expenses}
      />
      <EditTripSheet open={editTrip} onClose={() => setEditTrip(false)} trip={trip} hasExpenses={live.length > 0} />
      <Sheet open={sheet === "menu"} onClose={() => setSheet(null)} title={trip.name}>
        <div className="space-y-2">
          <MenuButton icon={<Pencil size={18} />} label="Edit trip" hint="Name, dates, budget" onClick={() => { setSheet(null); setEditTrip(true); }} />
          <MenuButton icon={<FileInput size={18} />} label="Import from a statement" hint="Paste card or bank transactions" onClick={() => setSheet("import")} />
          <MenuButton icon={<ImageIcon size={18} />} label="Trip Wrapped" hint="A shareable picture of the trip" onClick={() => setSheet("wrapped")} />
          {trip.closedAt ? (
            <MenuButton icon={<Unlock size={18} />} label="Reopen the trip" hint="Add or change expenses again" onClick={() => { void updateTrip(trip.id, { closedAt: null }); setSheet(null); toast("Trip reopened"); }} />
          ) : (
            <MenuButton icon={<Lock size={18} />} label="Close the trip" hint="Settle up and send everyone their amount" onClick={() => setSheet("close")} />
          )}
        </div>
      </Sheet>
      <CloseTripSheet open={sheet === "close"} onClose={() => setSheet(null)} trip={trip} members={members} wallets={data.wallets} topups={data.topups} expenses={data.expenses} summary={s} />
      <ImportSheet open={sheet === "import"} onClose={() => setSheet(null)} trip={trip} members={members} wallets={liveWallets} topups={data.topups} expenses={data.expenses} />
      {tripRecap ? <RecapSheet open={sheet === "recap"} onClose={() => setSheet(null)} recap={tripRecap} tripName={`${trip.emoji} ${trip.name}`.trim()} currency={trip.baseCurrency} /> : null}
      <SummarySheet open={sheet === "wrapped"} onClose={() => setSheet(null)} trip={trip} members={data.members} expenses={data.expenses} summary={s} />
    </main>
    </TripRoleContext.Provider>
  );
}

function MenuButton({ icon, label, hint, onClick }: { icon: React.ReactNode; label: string; hint: string; onClick: () => void }) {
  return (
    <button className="flex w-full items-center gap-3 rounded-xl border border-line bg-card p-3 text-left" onClick={onClick}>
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sunken text-brand">{icon}</span>
      <span><span className="block font-semibold">{label}</span><span className="block text-[13px] text-muted">{hint}</span></span>
    </button>
  );
}

function dateRange(t: LocalTrip): string {
  if (!t.startDate) return t.baseCurrency;
  const f = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  return t.endDate ? `${f(t.startDate)} to ${f(t.endDate)}` : `From ${f(t.startDate)}`;
}

function ExpenseList({ expenses, trip, pending, payerOf, onOpen }: {
  expenses: LocalExpense[]; trip: LocalTrip; pending: Set<string>; payerOf: (e: LocalExpense) => string; onOpen: (e: LocalExpense) => void;
}) {
  const groups = useMemo(() => {
    const map = new Map<string, LocalExpense[]>();
    for (const e of expenses) map.set(e.localDate, [...(map.get(e.localDate) ?? []), e]);
    return [...map.entries()];
  }, [expenses]);

  return (
    <div className="space-y-5">
      {groups.map(([date, items]) => {
        const dayTotal = items.reduce((s, e) => s + BigInt(e.baseAmount), 0n);
        return (
          <section key={date}>
            <div className="mb-2 flex items-baseline justify-between px-1 text-[13px] text-muted">
              <h3>{new Date(`${date}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" })}</h3>
              <Money minor={dayTotal} currency={trip.baseCurrency} />
            </div>
            <ul className="space-y-2">
              {items.map((e) => (
                <SwipeRow key={e.id} expense={e} trip={trip} unsynced={pending.has(`expense:${e.id}`)} payer={payerOf(e)} onOpen={() => onOpen(e)} />
              ))}
            </ul>
          </section>
        );
      })}
      <p className="pb-2 text-center text-[12px] text-muted">Swipe left to delete, right to copy to today.</p>
    </div>
  );
}

function SwipeRow({ expense: e, trip, unsynced, payer, onOpen }: {
  expense: LocalExpense; trip: LocalTrip; unsynced: boolean; payer: string; onOpen: () => void;
}) {
  const [dx, setDx] = useState(0);
  const start = useRef<{ x: number; y: number } | null>(null);
  const moved = useRef(false);
  const cat = categoryOf(e.category);
  const people = Object.keys(e.shares).length;

  function end() {
    if (dx < -90) {
      haptic(15);
      void setExpenseDeleted(e.id, true);
      toast(`Deleted ${e.title}`, { label: "Undo", run: () => void setExpenseDeleted(e.id, false) });
    } else if (dx > 90) {
      haptic(15);
      void duplicateExpense(e.id).then((id) => {
        if (id) toast(`Copied to today`, { label: "Undo", run: () => void setExpenseDeleted(id, true) });
      });
    }
    setDx(0);
    start.current = null;
  }

  return (
    <li className="swipe-wrap">
      <div className="swipe-under" style={{ background: dx < 0 ? "var(--danger)" : "var(--brand)", color: "var(--on-brand)" }} aria-hidden>
        <span>{dx > 0 ? "Copy to today" : ""}</span>
        <span>{dx < 0 ? "Delete" : ""}</span>
      </div>
      <div
        className="swipe-row card flex cursor-pointer items-center gap-3 p-3"
        style={{ transform: `translateX(${dx}px)`, transition: start.current ? "none" : "transform 220ms var(--ease-spring)" }}
        onPointerDown={(ev) => { start.current = { x: ev.clientX, y: ev.clientY }; moved.current = false; }}
        onPointerMove={(ev) => {
          if (!start.current) return;
          const ddx = ev.clientX - start.current.x;
          const ddy = ev.clientY - start.current.y;
          if (!moved.current && Math.abs(ddx) > 8 && Math.abs(ddx) > Math.abs(ddy)) {
            moved.current = true;
            (ev.currentTarget as HTMLElement).setPointerCapture(ev.pointerId);
          }
          if (moved.current) setDx(Math.max(-140, Math.min(140, ddx)));
        }}
        onPointerUp={() => { if (moved.current) end(); else { start.current = null; onOpen(); } }}
        onPointerCancel={() => { setDx(0); start.current = null; }}
        role="button"
        tabIndex={0}
        onKeyDown={(ev) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); onOpen(); } }}
        aria-label={`${e.title}, ${spokenMoney(e.originalAmount, e.originalCurrency)}, ${payer}${unsynced ? ", not synced yet" : ""}`}
      >
        <span className={`cat-badge cat-${e.category} grid size-10 shrink-0 place-items-center rounded-xl`}><cat.Icon size={18} /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{e.title}</span>
          <span className="block truncate text-[13px] text-muted">
            {payer} · {people} {people === 1 ? "person" : "people"}
            {e.fxMethod === "provisional" ? <span className="text-owe"> · offline rate</span> : null}
          </span>
        </span>
        <span className="text-right">
          <Money minor={e.originalAmount} currency={e.originalCurrency} className="block font-semibold" />
          {e.originalCurrency !== trip.baseCurrency ? <Money minor={e.baseAmount} currency={trip.baseCurrency} className="block text-[12px] text-muted" /> : null}
        </span>
        {unsynced ? <CloudOff size={14} className="shrink-0 text-muted" aria-hidden /> : null}
      </div>
    </li>
  );
}

function EditTripSheet({ open, onClose, trip, hasExpenses }: { open: boolean; onClose: () => void; trip: LocalTrip; hasExpenses: boolean }) {
  const [name, setName] = useState(trip.name);
  const [start, setStart] = useState(trip.startDate ?? "");
  const [end, setEnd] = useState(trip.endDate ?? "");
  const [currency, setCurrency] = useState(trip.baseCurrency);
  const [budget, setBudget] = useState("");
  const [busy, submit] = useSubmit();
  const { isTripOwner } = useTripRole();

  // Fill the form only when the sheet opens, so a background sync can't wipe what you're typing.
  useEffect(() => {
    if (!open) return;
    setName(trip.name); setStart(trip.startDate ?? ""); setEnd(trip.endDate ?? ""); setCurrency(trip.baseCurrency);
    setBudget(trip.budget ? toDecimalString(BigInt(trip.budget), trip.baseCurrency).replace(/\.0+$/, "") : "");
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const cur = hasExpenses ? trip.baseCurrency : currency;
  const budgetMinor = budget.trim() ? parseAmount(budget, cur) : null;
  const budgetOk = !budget.trim() || (budgetMinor !== null && budgetMinor > 0n);
  const datesOk = !start || !end || end >= start;

  const save = () => submit(async () => {
    await updateTrip(trip.id, {
      name: name.trim(), startDate: start || null, endDate: end || null, baseCurrency: cur,
      budget: budgetMinor && budgetMinor > 0n ? budgetMinor.toString() : null,
    });
    toast("Trip saved");
    onClose();
  });
  async function remove() {
    if (!window.confirm(`Delete ${trip.name}? This removes it from all your devices.`)) return;
    await updateTrip(trip.id, { deleted: true });
    onClose();
    navigate("/");
  }

  return (
    <Sheet open={open} onClose={onClose} title="Edit trip" footer={<button className="btn btn-primary w-full" disabled={!name.trim() || !budgetOk || !datesOk || busy} onClick={() => void save()}>Save changes</button>}>
      <label className="label" htmlFor="et-name">Trip name</label>
      <input id="et-name" className="field" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
      <div className="mt-4 grid grid-cols-2 gap-3">
        <div><label className="label" htmlFor="et-start">Starts</label><input id="et-start" className="field" type="date" value={start} onChange={(e) => setStart(e.target.value)} /></div>
        <div><label className="label" htmlFor="et-end">Ends</label><input id="et-end" className="field" type="date" value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} /></div>
      </div>
      {!datesOk ? <p className="mt-1 text-[13px] text-danger">The end date is before the start date.</p> : null}
      <label className="label mt-4" htmlFor="et-budget">Budget (optional)</label>
      <input id="et-budget" className="field num" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value.replace(/[^\d.,]/g, ""))} placeholder={`Total for the trip, in ${cur}`} />
      {!budgetOk ? <p className="mt-1 text-[13px] text-danger">Enter an amount like 50000.</p> : null}
      <label className="label mt-4" htmlFor="et-cur">Settle up in</label>
      <select id="et-cur" className="field" value={currency} disabled={hasExpenses} onChange={(e) => setCurrency(e.target.value)}>
        {COMMON_CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}
      </select>
      {hasExpenses ? <p className="mt-1 text-[13px] text-muted">Fixed once expenses exist, so balances never change underneath you.</p> : null}
      {isTripOwner ? <button className="btn btn-danger mt-6 w-full" onClick={() => void remove()}>Delete trip</button> : (
        <p className="mt-6 text-[13px] text-muted">Only the trip&apos;s owner can delete it.</p>
      )}
    </Sheet>
  );
}
