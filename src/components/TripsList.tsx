"use client";
import { useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Plus } from "lucide-react";
import { getDb, getMeta } from "@/lib/local/db";
import { createTrip, getProfile, saveProfile } from "@/lib/local/repo";
import { summarise } from "@/lib/ledger/summary";
import { topupTransfers } from "@/lib/ledger/wallets";
import { COMMON_CURRENCIES } from "@/lib/money/currencies";
import { parseAmount } from "@/lib/money/money";
import { Empty, Money, Sheet, haptic, useSubmit } from "./ui";
import { navigate } from "./nav";
import { asViewer, meOf, ownsTrip } from "@/lib/organisers";
import { useAccount } from "./TripRole";

const EMOJIS = ["🧳", "🏖️", "🏔️", "🏙️", "🚆", "✈️", "🏕️", "🍜", "🎉", "🛕"];

export function TripsList() {
  const account = useAccount();
  const data = useLiveQuery(async () => {
    const db = getDb();
    const [trips, members, expenses, settlements, claims, wallets, topups] = await Promise.all([
      db.trips.toArray(), db.members.toArray(), db.expenses.toArray(), db.settlements.toArray(), db.claims.where("status").equals("pending").toArray(),
      db.wallets.toArray(), db.topups.toArray(),
    ]);
    return { trips: trips.filter((t) => !t.deleted), members, expenses, settlements, claims, wallets, topups };
  }, []);
  const [creating, setCreating] = useState(false);

  const cards = useMemo(() => {
    if (!data) return [];
    return data.trips
      .map((t) => {
        // "You owe / you're owed" for the signed-in person: the owner, or the organiser's own member.
        const tripMembers = data.members.filter((m) => m.tripId === t.id);
        const s = summarise(
          t,
          asViewer(tripMembers, meOf(t, tripMembers, account.userId, account.organisers)).filter((m) => !m.deleted),
          data.expenses.filter((e) => e.tripId === t.id),
          data.settlements.filter((x) => x.tripId === t.id),
          topupTransfers(data.topups.filter((x) => x.tripId === t.id), data.wallets.filter((x) => x.tripId === t.id)),
        );
        // Most recent activity first: the trip you're on stays at the top.
        const activity = [t.updatedAt, ...data.expenses.filter((e) => e.tripId === t.id).map((e) => e.updatedAt), ...data.settlements.filter((x) => x.tripId === t.id).map((x) => x.updatedAt)]
          .reduce((a, b) => (b > a ? b : a), "");
        return { trip: t, s, activity, toConfirm: data.claims.filter((c) => c.tripId === t.id).length };
      })
      .sort((a, b) => (a.activity < b.activity ? 1 : a.activity > b.activity ? -1 : 0));
  }, [data, account]);

  if (!data || !account.ready) return null;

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
          {cards.map(({ trip, s, toConfirm }) => (
            <li key={trip.id}>
              <button className="card flex w-full items-center gap-4 p-4 text-left transition active:scale-[0.99]" onClick={() => navigate(`/trip/${trip.id}`)}>
                <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-sunken text-[26px]" aria-hidden>{trip.emoji}</span>
                <span className="min-w-0 flex-1">
                  <span className="display block truncate text-[17px] font-bold">{trip.name}</span>
                  <span className="block text-[13px] text-muted">
                    <Money minor={s.totalSpent} currency={trip.baseCurrency} /> spent{trip.startDate ? ` · ${shortRange(trip.startDate, trip.endDate)}` : ""}
                  </span>
                  {!ownsTrip(trip, account.userId) ? <span className="mt-1 block text-[12px] font-semibold text-brand">You&apos;re an organiser</span> : null}
                  {toConfirm > 0 ? <span className="mt-1 block text-[13px] font-semibold text-owe">{toConfirm} {toConfirm === 1 ? "payment" : "payments"} to confirm</span> : null}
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

function shortRange(start: string, end: string | null): string {
  const f = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  return end && end !== start ? `${f(start)} – ${f(end)}` : f(start);
}

function NewTripSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [name, setName] = useState("");
  const [emoji, setEmoji] = useState(EMOJIS[0]);
  const [currency, setCurrency] = useState<string | null>(null);
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [budget, setBudget] = useState("");
  const [busy, submit] = useSubmit();
  const profile = useLiveQuery(() => getProfile(), []);
  const session = useLiveQuery(() => getMeta<{ email?: string }>("session"), []);
  const base = currency ?? profile?.homeCurrency ?? "INR";
  // v16: friends see your name on the trip. If it's still the email-style default, ask for it here.
  const emailName = (session?.email ?? "").split("@")[0];
  const askName = !!profile && (!profile.displayName || profile.displayName === emailName);
  const [myName, setMyName] = useState<string | null>(null);
  const nameToUse = (myName ?? profile?.displayName ?? "").trim();

  const budgetMinor = budget.trim() ? parseAmount(budget, base) : null;
  const budgetOk = !budget.trim() || (budgetMinor !== null && budgetMinor > 0n);

  const create = () => submit(async () => {
    if (askName && profile && nameToUse && nameToUse !== profile.displayName) await saveProfile({ ...profile, displayName: nameToUse.slice(0, 60) });
    const id = await createTrip({
      name, emoji, baseCurrency: base, startDate: start || null, endDate: end && (!start || end >= start) ? end : null,
      budget: budgetMinor && budgetMinor > 0n ? budgetMinor.toString() : null,
    });
    haptic(15);
    setName(""); setStart(""); setEnd(""); setCurrency(null); setBudget(""); setEmoji(EMOJIS[0]); setMyName(null);
    onClose();
    navigate(`/trip/${id}`);
  });

  return (
    <Sheet
      open={open}
      onClose={onClose}
      title="New trip"
      footer={<button className="btn btn-primary w-full" disabled={!name.trim() || !budgetOk || busy || (askName && !nameToUse)} onClick={() => void create()}>Create trip</button>}
    >
      <label className="label" htmlFor="trip-name">Trip name</label>
      <input id="trip-name" className="field" autoFocus maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Goa, December" />
      {askName ? (
        <>
          <label className="label mt-4" htmlFor="trip-myname">Your name</label>
          <input id="trip-myname" className="field" maxLength={60} value={myName ?? profile?.displayName ?? ""} onChange={(e) => setMyName(e.target.value)} placeholder="What friends call you" />
          <p className="mt-1 text-[13px] text-muted">Friends see this on the trip and their page. Change it any time in Settings.</p>
        </>
      ) : null}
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
      <label className="label mt-4" htmlFor="trip-budget">Budget (optional)</label>
      <input id="trip-budget" className="field num" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value.replace(/[^\d.,]/g, ""))} placeholder={`Total for the trip, in ${base}`} />
      <p className={`mt-1 text-[13px] ${budgetOk ? "text-muted" : "text-danger"}`}>
        {budgetOk ? "With dates, you get a daily allowance that adjusts as you spend." : "Enter an amount like 50000."}
      </p>
    </Sheet>
  );
}
