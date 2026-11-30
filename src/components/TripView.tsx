"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ChevronLeft, CloudOff, Pencil, Plus } from "lucide-react";
import { getDb, getMeta, setMeta } from "@/lib/local/db";
import { duplicateExpense, setExpenseDeleted, todayLocal, updateTrip } from "@/lib/local/repo";
import { summarise } from "@/lib/ledger/summary";
import { prefetchRates } from "@/lib/fx/client";
import type { LocalExpense, LocalTrip } from "@/lib/local/types";
import { COMMON_CURRENCIES } from "@/lib/money/currencies";
import { Empty, Money, RollingMoney, Segmented, Sheet, haptic, toast } from "./ui";
import { ExpenseSheet } from "./ExpenseSheet";
import { BalancesPanel } from "./BalancesPanel";
import { PeoplePanel } from "./PeoplePanel";
import { categoryOf } from "./categories";
import { navigate } from "./nav";

type Tab = "expenses" | "balances" | "people";

export function TripView({ tripId }: { tripId: string }) {
  const data = useLiveQuery(async () => {
    const db = getDb();
    const [trip, members, expenses, settlements, pendingKeys] = await Promise.all([
      db.trips.get(tripId),
      db.members.where("tripId").equals(tripId).toArray(),
      db.expenses.where("tripId").equals(tripId).toArray(),
      db.settlements.where("tripId").equals(tripId).toArray(),
      db.outbox.where("tripId").equals(tripId).primaryKeys(),
    ]);
    return { trip, members, expenses, settlements, pending: new Set(pendingKeys as string[]) };
  }, [tripId]);

  const [tab, setTab] = useState<Tab>("expenses");
  const [editing, setEditing] = useState<LocalExpense | null | undefined>(undefined); // undefined = closed, null = new
  const [editTrip, setEditTrip] = useState(false);
  const [celebrate, setCelebrate] = useState(false);

  const members = useMemo(() => (data?.members ?? []).filter((m) => !m.deleted), [data]);
  const summary = useMemo(() => {
    if (!data?.trip) return null;
    return summarise(data.trip, data.members, data.expenses, data.settlements);
  }, [data]);

  // Warm the rate cache for this trip's currencies while there's signal.
  useEffect(() => {
    if (!data?.trip) return;
    const currencies = data.expenses.map((e) => e.originalCurrency);
    void prefetchRates(data.trip.baseCurrency, currencies, todayLocal());
  }, [data?.trip?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // One celebration per trip, the first time every balance reaches zero.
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

  if (!data) return null;
  if (!data.trip || data.trip.deleted) {
    return <Empty title="Trip not found" body="It may have been deleted on another device." action={<button className="btn btn-quiet" onClick={() => navigate("/")}>Back to trips</button>} />;
  }
  const trip = data.trip;
  const s = summary!;
  const live = data.expenses.filter((e) => !e.deleted).sort((a, b) => (a.localDate === b.localDate ? (a.createdAt < b.createdAt ? 1 : -1) : a.localDate < b.localDate ? 1 : -1));
  const nameOf = (id: string) => {
    const m = data.members.find((x) => x.id === id);
    return m?.isOwner ? "You" : m?.displayName ?? "Someone";
  };

  return (
    <main className="px-4">
      <div className="mb-3 flex items-center gap-2">
        <button className="grid size-9 place-items-center rounded-full border border-line bg-card" onClick={() => navigate("/")} aria-label="Back to trips">
          <ChevronLeft size={19} />
        </button>
        <h1 className="display min-w-0 flex-1 truncate text-[22px] font-extrabold">
          <span aria-hidden className="mr-1.5">{trip.emoji}</span>{trip.name}
        </h1>
        <button className="grid size-9 place-items-center rounded-full border border-line bg-card" onClick={() => setEditTrip(true)} aria-label="Edit trip">
          <Pencil size={16} />
        </button>
      </div>

      <section className="pass mb-4" aria-label="Your balance">
        <div className="pass-main">
          <p className="pass-kicker">{s.ownerBalance > 0n ? "You're owed" : s.ownerBalance < 0n ? "You owe" : "All square"}</p>
          <RollingMoney minor={s.ownerBalance < 0n ? -s.ownerBalance : s.ownerBalance} currency={trip.baseCurrency} className="pass-amount block" />
          <p className="pass-kicker mt-2">{dateRange(trip)}</p>
        </div>
        <div className="pass-stub">
          <span className="pass-kicker">Spent</span>
          <RollingMoney minor={s.totalSpent} currency={trip.baseCurrency} className="display text-[17px] font-bold" />
          <span className="pass-kicker mt-2">{live.length} {live.length === 1 ? "expense" : "expenses"}</span>
        </div>
        {s.settled && celebrate ? <span className="stamp" aria-label="Trip settled">Settled</span> : null}
      </section>

      <div className="mb-4">
        <Segmented<Tab>
          label="Trip sections"
          value={tab}
          onChange={setTab}
          options={[{ value: "expenses", label: "Expenses" }, { value: "balances", label: "Balances" }, { value: "people", label: `People · ${members.length}` }]}
        />
      </div>

      {tab === "expenses" ? (
        live.length === 0 ? (
          <Empty title="Log the first one" body="Tap + to add an expense. It saves instantly, even with no signal." />
        ) : (
          <ExpenseList expenses={live} trip={trip} pending={data.pending} nameOf={nameOf} onOpen={(e) => setEditing(e)} />
        )
      ) : tab === "balances" ? (
        <BalancesPanel trip={trip} members={members} allMembers={data.members} settlements={data.settlements} summary={s} />
      ) : (
        <PeoplePanel trip={trip} members={members} balances={s.balances} pending={data.pending} />
      )}

      <button className="fab" aria-label="Add expense" onClick={() => { haptic(); setEditing(null); }}>
        <Plus size={28} strokeWidth={2.4} />
      </button>

      <ExpenseSheet
        open={editing !== undefined}
        onClose={() => setEditing(undefined)}
        trip={trip}
        members={members}
        expense={editing ?? null}
        lastExpense={live[0] ?? null}
      />
      <EditTripSheet open={editTrip} onClose={() => setEditTrip(false)} trip={trip} hasExpenses={live.length > 0} />
    </main>
  );
}

function dateRange(t: LocalTrip): string {
  if (!t.startDate) return t.baseCurrency;
  const f = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  return t.endDate ? `${f(t.startDate)} to ${f(t.endDate)}` : `From ${f(t.startDate)}`;
}

function ExpenseList({ expenses, trip, pending, nameOf, onOpen }: {
  expenses: LocalExpense[]; trip: LocalTrip; pending: Set<string>; nameOf: (id: string) => string; onOpen: (e: LocalExpense) => void;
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
                <SwipeRow key={e.id} expense={e} trip={trip} unsynced={pending.has(`expense:${e.id}`)} payer={nameOf(e.payerMemberId)} onOpen={() => onOpen(e)} />
              ))}
            </ul>
          </section>
        );
      })}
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
        if (id) toast(`Duplicated for today`, { label: "Undo", run: () => void setExpenseDeleted(id, true) });
      });
    }
    setDx(0);
    start.current = null;
  }

  return (
    <li className="swipe-wrap">
      <div className="swipe-under" style={{ background: dx < 0 ? "var(--danger)" : "var(--brand)", color: "var(--on-brand)" }} aria-hidden>
        <span>{dx > 0 ? "Duplicate" : ""}</span>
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
        onKeyDown={(ev) => { if (ev.key === "Enter") onOpen(); }}
        aria-label={`${e.title}, ${e.originalCurrency} ${e.originalAmount}`}
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sunken text-muted"><cat.Icon size={18} /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{e.title}</span>
          <span className="block truncate text-[13px] text-muted">
            {payer} paid · {people} {people === 1 ? "person" : "people"}
            {e.fxMethod === "provisional" ? <span className="text-owe"> · rate to check</span> : null}
          </span>
        </span>
        <span className="text-right">
          <Money minor={e.originalAmount} currency={e.originalCurrency} className="block font-semibold" />
          {e.originalCurrency !== trip.baseCurrency ? <Money minor={e.baseAmount} currency={trip.baseCurrency} className="block text-[12px] text-muted" /> : null}
        </span>
        {unsynced ? <CloudOff size={14} className="shrink-0 text-muted" aria-label="Not synced yet" /> : null}
      </div>
    </li>
  );
}

function EditTripSheet({ open, onClose, trip, hasExpenses }: { open: boolean; onClose: () => void; trip: LocalTrip; hasExpenses: boolean }) {
  const [name, setName] = useState(trip.name);
  const [start, setStart] = useState(trip.startDate ?? "");
  const [end, setEnd] = useState(trip.endDate ?? "");
  const [currency, setCurrency] = useState(trip.baseCurrency);
  useEffect(() => {
    if (open) { setName(trip.name); setStart(trip.startDate ?? ""); setEnd(trip.endDate ?? ""); setCurrency(trip.baseCurrency); }
  }, [open, trip]);

  async function save() {
    await updateTrip(trip.id, { name: name.trim(), startDate: start || null, endDate: end || null, baseCurrency: hasExpenses ? trip.baseCurrency : currency });
    onClose();
  }
  async function remove() {
    if (!window.confirm(`Delete ${trip.name}? This removes it from all your devices.`)) return;
    await updateTrip(trip.id, { deleted: true });
    onClose();
    navigate("/");
  }

  return (
    <Sheet open={open} onClose={onClose} title="Edit trip" footer={<button className="btn btn-primary w-full" disabled={!name.trim()} onClick={() => void save()}>Save changes</button>}>
      <label className="label" htmlFor="et-name">Trip name</label>
      <input id="et-name" className="field" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
      <div className="mt-4 grid grid-cols-2 gap-3">
        <div><label className="label" htmlFor="et-start">Starts</label><input id="et-start" className="field" type="date" value={start} onChange={(e) => setStart(e.target.value)} /></div>
        <div><label className="label" htmlFor="et-end">Ends</label><input id="et-end" className="field" type="date" value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} /></div>
      </div>
      <label className="label mt-4" htmlFor="et-cur">Settle up in</label>
      <select id="et-cur" className="field" value={currency} disabled={hasExpenses} onChange={(e) => setCurrency(e.target.value)}>
        {COMMON_CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}
      </select>
      {hasExpenses ? <p className="mt-1 text-[13px] text-muted">Fixed once expenses exist, so balances never change underneath you.</p> : null}
      <button className="btn btn-danger mt-6 w-full" onClick={() => void remove()}>Delete trip</button>
    </Sheet>
  );
}


