"use client";
import { useEffect, useState } from "react";
import { ShieldCheck, UserPlus } from "lucide-react";
import type { LocalMember, LocalTrip } from "@/lib/local/types";
import { organisedBy, tripOwnerMember } from "@/lib/organisers";
import { syncEngine } from "@/lib/sync/engine";
import { Avatar, toast, useOnline, useSubmit } from "./ui";
import { isRealOwner, useTripRole } from "./TripRole";

type Row = { memberId: string; addedAt: string };
const day = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
};

/** For an organiser: who runs this trip. */
export function OrganisedBy({ members }: { members: LocalMember[] }) {
  const role = useTripRole();
  const owner = tripOwnerMember(members.map((m) => ({ ...m, isOwner: isRealOwner(m) })));
  const others = role.organisers.filter((o) => o.memberId !== role.meId).map((o) => members.find((m) => m.id === o.memberId)?.displayName).filter((n): n is string => !!n);
  return (
    <p className="mb-3 flex items-center gap-2 rounded-xl border border-line bg-card p-3 text-[14px]" role="note">
      <ShieldCheck size={17} className="shrink-0 text-brand" />
      <span>Organised by {organisedBy(owner?.displayName ?? "the owner", others, true)}</span>
    </p>
  );
}

/** For the owner: add or remove organisers (needs migration 015 and signal). */
export function OrganisersCard({ trip, members, pending }: { trip: LocalTrip; members: LocalMember[]; pending: Set<string> }) {
  const role = useTripRole();
  const online = useOnline();
  const [rows, setRows] = useState<Row[]>(role.organisers.map((o) => ({ memberId: o.memberId, addedAt: o.addedAt })));
  const [who, setWho] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, submit] = useSubmit();

  useEffect(() => { setRows(role.organisers.map((o) => ({ memberId: o.memberId, addedAt: o.addedAt }))); }, [role.organisers]);

  const nameOf = (id: string) => members.find((m) => m.id === id)?.displayName ?? "Someone";
  const choices = members.filter((m) => !isRealOwner(m) && !rows.some((r) => r.memberId === m.id));
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());

  async function call(body: Record<string, unknown>): Promise<Row[] | null> {
    setError(null);
    const res = await fetch("/api/organisers", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
    const j = (await res.json().catch(() => ({}))) as { error?: string; organisers?: Row[] };
    if (!res.ok) { setError(j.error ?? "Couldn't reach the server. Try again."); return null; }
    syncEngine.requestSync(0);
    return j.organisers ?? [];
  }

  const add = () => submit(async () => {
    if (pending.has(`member:${who}`)) { setError("This person hasn't synced yet. Wait for the sync pill to clear, then try again."); return; }
    const next = await call({ trip: trip.id, member: who, email: email.trim() });
    if (!next) return;
    setRows(next);
    toast(`${nameOf(who)} can now sign in with ${email.trim()}`);
    setWho(""); setEmail("");
  });
  const remove = (memberId: string) => submit(async () => {
    if (!window.confirm(`Remove ${nameOf(memberId)} as an organiser? The trip leaves their phone at its next sync, with anything they haven't synced yet.`)) return;
    const next = await call({ trip: trip.id, member: memberId, action: "remove" });
    if (!next) return;
    setRows(next);
    toast(`${nameOf(memberId)} is no longer an organiser`);
  });

  return (
    <section aria-label="Organisers">
      <h2 className="display mb-2 text-[18px] font-bold">Organisers</h2>
      <p className="mb-3 text-[14px] text-muted">
        An organiser signs in on their own phone with their email and runs the trip with you: expenses, payments, the plan and friends&apos; expenses, offline too.
        Only you can delete the trip, turn the link off, set dates of birth or change organisers.
      </p>
      {rows.length > 0 ? (
        <ul className="card mb-3 divide-y divide-[var(--border)]">
          {rows.map((r) => (
            <li key={r.memberId} className="flex items-center gap-3 px-3 py-2">
              <Avatar name={nameOf(r.memberId)} id={r.memberId} size={28} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{nameOf(r.memberId)}</span>
                <span className="block text-[12px] text-muted">Organiser since {day(r.addedAt)}</span>
              </span>
              <button className="btn btn-ghost min-h-0 px-3 py-1.5 text-[13px]" disabled={busy || !online} onClick={() => void remove(r.memberId)} aria-label={`Remove ${nameOf(r.memberId)} as organiser`}>Remove</button>
            </li>
          ))}
        </ul>
      ) : null}
      {choices.length > 0 ? (
        <div className="card p-4">
          <label className="label" htmlFor="org-who">Who</label>
          <select id="org-who" className="field" value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="">Pick a person</option>
            {choices.map((m) => <option key={m.id} value={m.id}>{m.displayName}</option>)}
          </select>
          <label className="label mt-3" htmlFor="org-email">Their email</label>
          <input id="org-email" className="field" type="email" inputMode="email" autoCapitalize="off" autoCorrect="off" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" />
          <p className="mt-1 text-[12px] text-muted">They sign in at this app with that email and a code. No password.</p>
          {error ? <p className="mt-2 text-[13px] text-danger" role="alert">{error}</p> : null}
          <button className="btn btn-primary mt-3 w-full" disabled={!who || !emailOk || busy || !online} onClick={() => void add()}>
            <UserPlus size={17} /> {online ? "Add organiser" : "Needs signal"}
          </button>
        </div>
      ) : error ? <p className="text-[13px] text-danger" role="alert">{error}</p> : null}
    </section>
  );
}
