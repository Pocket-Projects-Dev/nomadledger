"use client";
import { useCallback, useEffect, useState } from "react";
import { isRealOwner } from "./TripRole";
import { Check, KeyRound } from "lucide-react";
import type { LocalMember, LocalTrip } from "@/lib/local/types";
import { dobLabel, parseDob, typeDob } from "@/lib/share/dob";
import { Avatar, Sheet, toast, useOnline } from "./ui";

type Status = {
  set: boolean; needsReset: boolean; failed: number; locked: boolean; permanent: boolean;
  lockedUntil: string | null; signIns: number; lastSignInAt: string | null; lastDevice: string | null;
};
type State = { people: Record<string, Status> } | { error: string } | null;

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

function useAccess(tripId: string, online: boolean) {
  const [state, setState] = useState<State>(null);
  const load = useCallback(async () => {
    if (!navigator.onLine) return;
    try {
      const res = await fetch(`/api/share/access?trip=${tripId}`, { cache: "no-store" });
      const j = (await res.json().catch(() => ({}))) as { people?: Record<string, Status>; error?: string };
      setState(res.ok && j.people ? { people: j.people } : { error: j.error ?? "Couldn't load sign-ins." });
    } catch { /* offline */ }
  }, [tripId]);
  useEffect(() => { void load(); }, [load, online]);
  // v16: keep "N signed in" current while People is open: on return to the app and every 30 s.
  useEffect(() => {
    const again = () => { if (document.visibilityState === "visible" && navigator.onLine) void load(); };
    const t = window.setInterval(again, 30_000);
    document.addEventListener("visibilitychange", again);
    window.addEventListener("focus", again);
    return () => { window.clearInterval(t); document.removeEventListener("visibilitychange", again); window.removeEventListener("focus", again); };
  }, [load]);
  return { state, setState, load };
}

async function act(tripId: string, memberId: string, action: "set" | "clear" | "unlock" | "signout", dob?: string) {
  const res = await fetch("/api/share/access", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ trip: tripId, member: memberId, action, dob }) });
  const j = (await res.json().catch(() => ({}))) as { people?: Record<string, Status>; error?: string };
  if (!res.ok || !j.people) throw new Error(j.error ?? "Couldn't save that. Try again.");
  return j.people;
}

function statusLine(s: Status | undefined): { text: string; tone: "muted" | "owe" | "ok" } {
  if (!s || !s.set) return { text: "No date of birth yet: can't sign in", tone: "owe" };
  if (s.needsReset) return { text: "Add the date again (server key changed)", tone: "owe" };
  if (s.locked) return { text: s.permanent ? "Locked after 10 wrong tries" : `Locked until ${when(s.lockedUntil!)} (wrong tries)`, tone: "owe" };
  if (s.signIns > 0 && s.lastSignInAt) return { text: `Signed in ${s.signIns}× · last ${when(s.lastSignInAt)}${s.lastDevice ? ` on ${s.lastDevice}` : ""}`, tone: "ok" };
  return { text: s.failed ? `Date added · ${s.failed} wrong ${s.failed === 1 ? "try" : "tries"}` : "Date added · not signed in yet", tone: "muted" };
}

/** People tab: how friends sign in, and who has. Dates of birth go to the server only. */
export function GuestAccessCard({ trip, members, pending }: { trip: LocalTrip; members: LocalMember[]; pending: Set<string> }) {
  const online = useOnline();
  const { state, setState, load } = useAccess(trip.id, online);
  const [open, setOpen] = useState(false);
  const friends = members.filter((m) => !isRealOwner(m));
  const people = state && "people" in state ? state.people : null;
  const added = people ? friends.filter((m) => people[m.id]?.set && !people[m.id]?.needsReset).length : 0;
  const signedIn = people ? friends.filter((m) => (people[m.id]?.signIns ?? 0) > 0).length : 0;
  const locked = people ? friends.filter((m) => people[m.id]?.locked).length : 0;

  return (
    <div className="card mt-3 p-4" aria-label="Friends' sign-in">
      <p className="flex items-center gap-2 font-semibold"><KeyRound size={17} className="text-brand" /> Friends&apos; sign-in</p>
      <p className="mt-1 text-[13px] text-muted">Friends open the trip link, tap their name and type their date of birth. Their phone remembers them, and their own documents open.</p>
      {!online && !people ? <p className="mt-2 rounded-lg bg-sunken p-2 text-[13px]">Needs signal to check who has signed in.</p>
        : state && "error" in state ? <p className="mt-2 rounded-lg bg-sunken p-2 text-[13px] text-owe">{state.error}</p>
        : people ? (
          <p className="mt-2 text-[14px]">
            <strong>{added} of {friends.length}</strong> dates added · <strong>{signedIn}</strong> signed in
            {locked ? <span className="text-owe"> · {locked} locked</span> : null}
          </p>
        ) : <p className="mt-2 text-[13px] text-muted">Checking…</p>}
      <button className={`btn mt-3 w-full ${people && added < friends.length ? "btn-primary" : "btn-quiet"}`} disabled={!online} onClick={() => { setOpen(true); void load(); }}>
        {people && added < friends.length ? "Add dates of birth" : "Manage sign-ins"}
      </button>
      <AccessSheet open={open} onClose={() => setOpen(false)} trip={trip} friends={friends} people={people} pending={pending}
        onChange={(p) => setState({ people: p })} />
    </div>
  );
}

function AccessSheet({ open, onClose, trip, friends, people, pending, onChange }: {
  open: boolean; onClose: () => void; trip: LocalTrip; friends: LocalMember[]; people: Record<string, Status> | null; pending: Set<string>;
  onChange: (p: Record<string, Status>) => void;
}) {
  return (
    <Sheet open={open} onClose={onClose} title="Friends' sign-in">
      <p className="mb-3 text-[13px] text-muted">
        Type each date as day/month/year. It goes straight to the server as a coded fingerprint: this phone doesn&apos;t keep it and nobody can read it back,
        so if one&apos;s wrong, just type it again. Anyone who knows a friend&apos;s birthday can open their page and documents.
      </p>
      <ul className="divide-y divide-[var(--border)]">
        {friends.map((m) => <AccessRow key={m.id} trip={trip} member={m} status={people?.[m.id]} unsynced={pending.has(`member:${m.id}`)} onChange={onChange} />)}
      </ul>
    </Sheet>
  );
}

function AccessRow({ trip, member, status, unsynced, onChange }: {
  trip: LocalTrip; member: LocalMember; status: Status | undefined; unsynced: boolean; onChange: (p: Record<string, Status>) => void;
}) {
  const [editing, setEditing] = useState(!status?.set || !!status?.needsReset);
  const [dob, setDob] = useState("");
  const [busy, setBusy] = useState(false);
  const iso = parseDob(dob);
  const line = statusLine(status);
  useEffect(() => { if (status && (!status.set || status.needsReset)) setEditing(true); }, [status]);

  const run = async (action: "set" | "clear" | "unlock" | "signout", msg: string) => {
    setBusy(true);
    try {
      onChange(await act(trip.id, member.id, action, action === "set" ? iso ?? undefined : undefined));
      toast(msg);
      if (action === "set") { setDob(""); setEditing(false); }
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't save that.");
    }
    setBusy(false);
  };

  return (
    <li className="py-3">
      <div className="flex items-center gap-3">
        <Avatar name={member.displayName} id={member.id} size={30} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{member.displayName}</span>
          <span className={`block text-[12px] ${line.tone === "owe" ? "text-owe" : line.tone === "ok" ? "text-owed" : "text-muted"}`}>{unsynced ? "Waiting to sync. Try once the sync pill clears." : line.text}</span>
        </span>
        {status?.set && !editing ? <button type="button" className="min-h-[40px] shrink-0 px-2 text-[14px] font-semibold text-brand" onClick={() => setEditing(true)}>Change</button> : null}
      </div>
      {editing ? (
        <form className="mt-2 flex items-start gap-2" onSubmit={(e) => { e.preventDefault(); if (iso) void run("set", `${member.displayName.split(/\s+/)[0]}'s date saved`); }}>
          <div className="min-w-0 flex-1">
            <input className="field num" inputMode="numeric" placeholder="DD/MM/YYYY" maxLength={10} value={dob} aria-label={`${member.displayName}'s date of birth`}
              onChange={(e) => setDob(typeDob(e.target.value))} enterKeyHint="done" autoComplete="off" />
            <span className="mt-0.5 block min-h-[16px] text-[12px] text-muted">{iso ? dobLabel(iso) : dob.replace(/\D/g, "").length === 8 ? "Not a real date" : ""}</span>
          </div>
          <button className="btn btn-primary shrink-0 px-4" disabled={!iso || busy || unsynced} aria-label={`Save ${member.displayName}'s date of birth`}>
            {busy ? "…" : <><Check size={16} /> Save</>}
          </button>
        </form>
      ) : null}
      {status?.set && !editing ? (
        <div className="mt-1 flex flex-wrap gap-x-4 pl-[42px] text-[13px]">
          {status.locked || status.failed > 0 ? <button type="button" className="min-h-[36px] font-semibold text-brand" disabled={busy} onClick={() => void run("unlock", "Unlocked: wrong tries reset")}>Unlock</button> : null}
          {status.signIns > 0 ? (
            <button type="button" className="min-h-[36px] font-semibold text-brand" disabled={busy}
              onClick={() => { if (window.confirm(`Sign ${member.displayName} out on every phone? They type their date of birth again to get back in.`)) void run("signout", "Signed out on every phone"); }}>
              Sign out everywhere
            </button>
          ) : null}
          <button type="button" className="min-h-[36px] text-muted" disabled={busy}
            onClick={() => { if (window.confirm(`Remove ${member.displayName}'s date of birth? They're signed out and can't sign in until you add it again.`)) void run("clear", "Removed"); }}>
            Remove
          </button>
        </div>
      ) : null}
    </li>
  );
}
