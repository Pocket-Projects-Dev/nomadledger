"use client";
import { useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Plus } from "lucide-react";
import { getDb } from "@/lib/local/db";
import { createTrip, getProfile } from "@/lib/local/repo";
import { summarise } from "@/lib/ledger/summary";
import { COMMON_CURRENCIES } from "@/lib/money/currencies";
import { Empty, Money, Sheet, haptic } from "./ui";
import { navigate } from "./nav";

const EMOJIS = ["🧳", "🏖️", "🏔️", "🏙️", "🚆", "✈️", "🏕️", "🍜", "🎉", "🛕"];

export function TripsList() {
  const data = useLiveQuery(async () => {
    const db = getDb();
    const [trips, members, expenses, settlements] = await Promise.all([
      db.trips.toArray(), db.members.toArray(), db.expenses.toArray(), db.settlements.toArray(),
    ]);
    return { trips: trips.filter((t) => !t.deleted), members, expenses, settlements };
  }, []);
  const [creating, setCreating] = useState(false);

  const cards = useMemo(() => {
    if (!data) return [];
    return data.trips
      .map((t) => {
        const s = summarise(
          t,
          data.members.filter((m) => m.tripId === t.id && !m.deleted),
          data.expenses.filter((e) => e.tripId === t.id),
          data.settlements.filter((x) => x.tripId === t.id),
        );
        return { trip: t, s };
      })
      .sort((a, b) => (a.trip.updatedAt < b.trip.updatedAt ? 1 : -1));
  }, [data]);

  if (!data) return null;

  return (
    <main className="px-4">
      <h1 className="display mb-4 mt-2 text-[30px] font-extrabold tracking-tight">Your trips</h1>
      {cards.length === 0 ? (
        <Empty
          title="Plan your first trip"
          body="Create a trip, add the people you're travelling with, and log what you pay. Works with no signal."
          action={<button className="btn btn-primary" onClick={() => setCreating(true)}>New trip</button>}
        />
      ) : (
        <ul className="space-y-3">
          {cards.map(({ trip, s }) => (
            <li key={trip.id}>
              <button className="card flex w-full items-center gap-4 p-4 text-left transition active:scale-[0.99]" onClick={() => navigate(`/trip/${trip.id}`)}>
                <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-sunken text-[26px]" aria-hidden>{trip.emoji}</span>
                <span className="min-w-0 flex-1">
                  <span className="display block truncate text-[17px] font-bold">{trip.name}</span>
                  <span className="block text-[13px] text-muted">
                    <Money minor={s.totalSpent} currency={trip.baseCurrency} /> spent
                  </span>
                </span>
                <span className="text-right text-[13px]">
                  {s.ownerBalance > 0n ? (
                    <><span className="block text-muted">to collect</span><Money minor={s.ownerBalance} currency={trip.baseCurrency} className="font-semibold text-owed" /></>
                  ) : s.ownerBalance < 0n ? (
                    <><span className="block text-muted">you owe</span><Money minor={-s.ownerBalance} currency={trip.baseCurrency} className="font-semibold text-owe" /></>
                  ) : (
                    <span className="text-muted">All square</span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <button className="fab" aria-label="New trip" onClick={() => { haptic(); setCreating(true); }}>
        <Plus size={28} strokeWidth={2.4} />
      </button>
      <NewTripSheet open={creating} onClose={() => setCreating(false)} />
    </main>
  );
}

function NewTripSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [name, setName] = useState("");
  const [emoji, setEmoji] = useState(EMOJIS[0]);
  const [currency, setCurrency] = useState<string | null>(null);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const profile = useLiveQuery(() => getProfile(), []);
  const base = currency ?? profile?.homeCurrency ?? "INR";

  async function create() {
    const id = await createTrip({ name, emoji, baseCurrency: base, startDate: start || null, endDate: end || null });
    haptic(15);
    setName(""); setStart(""); setEnd(""); setCurrency(null);
    onClose();
    navigate(`/trip/${id}`);
  }

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="New trip"
      footer={<button className="btn btn-primary w-full" disabled={!name.trim()} onClick={() => void create()}>Create trip</button>}
    >
      <label className="label" htmlFor="trip-name">Trip name</label>
      <input id="trip-name" className="field" autoFocus maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Goa, December" />
      <p className="label mt-4">Icon</p>
      <div className="flex flex-wrap gap-2">
        {EMOJIS.map((e) => (
          <button key={e} type="button" className="chip text-[20px]" aria-pressed={emoji === e} onClick={() => setEmoji(e)} aria-label={`Icon ${e}`}>{e}</button>
        ))}
      </div>
      <label className="label mt-4" htmlFor="trip-currency">Settle up in</label>
      <select id="trip-currency" className="field" value={base} onChange={(e) => setCurrency(e.target.value)}>
        {COMMON_CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}
      </select>
      <p className="mt-1 text-[13px] text-muted">Balances are kept in this currency. Expenses can be in any currency.</p>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <div>
          <label className="label" htmlFor="trip-start">Starts (optional)</label>
          <input id="trip-start" className="field" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor="trip-end">Ends (optional)</label>
          <input id="trip-end" className="field" type="date" value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} />
        </div>
      </div>
    </Sheet>
  );
}
