"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Inbox } from "lucide-react";
import type { LocalExpense, LocalMember, LocalTopup, LocalTrip, LocalWallet } from "@/lib/local/types";
import { toDecimalString } from "@/lib/money/money";
import { categoryOf } from "./categories";
import { ExpenseSheet, type ExpensePrefill } from "./ExpenseSheet";
import { Money, Sheet, toast } from "./ui";

/**
 * Expenses friends sent from their page (F1). A banner like the "I've paid" one; Review & add opens
 * the normal expense form filled in, and saving it there is what changes balances. Only then is the
 * request marked approved, with the new expense's id. If that can't reach the server yet (no signal,
 * or the expense hasn't synced), the request→expense pair waits in localStorage and is retried,
 * and the request stays hidden here meanwhile so it can't be added twice. Not adding = reject.
 */
export type FriendRequest = {
  id: string; trip_id: string; member_id: string; payer_id: string; amount_minor: number | string; currency: string;
  title: string; category: string; local_date: string; split_ids: string[]; note: string | null;
  status: "pending" | "approved" | "rejected"; expense_id: string | null; created_at: string; decided_at: string | null;
};

const mapKey = (tripId: string) => `nl_req_added_${tripId}`;
const listKey = (tripId: string) => `nl_req_list_${tripId}`;
function readMap(tripId: string): Record<string, string> {
  try { const v = JSON.parse(localStorage.getItem(mapKey(tripId)) ?? "{}"); return v && typeof v === "object" ? v : {}; } catch { return {}; }
}
function writeMap(tripId: string, m: Record<string, string>) {
  try { if (Object.keys(m).length) localStorage.setItem(mapKey(tripId), JSON.stringify(m)); else localStorage.removeItem(mapKey(tripId)); } catch { /* full */ }
}

export function useFriendRequests(tripId: string, online: boolean) {
  const [list, setList] = useState<FriendRequest[]>([]);
  const [added, setAdded] = useState<Record<string, string>>({});
  const [needs014, setNeeds014] = useState(false);

  useEffect(() => {
    setAdded(readMap(tripId));
    try { setList(JSON.parse(localStorage.getItem(listKey(tripId)) ?? "[]")); } catch { /* none saved */ }
  }, [tripId]);

  /** Mark saved ones approved; anything that can't get through yet stays in the map. */
  const flush = useCallback(async () => {
    const m = readMap(tripId);
    for (const [request, expense] of Object.entries(m)) {
      try {
        const r = await fetch("/api/requests", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ trip: tripId, request, action: "approve", expense }) });
        if (r.status === 200 || r.status === 409 || r.status === 404) { delete m[request]; writeMap(tripId, m); }
      } catch { break; }
    }
    setAdded({ ...readMap(tripId) });
  }, [tripId]);

  const load = useCallback(async () => {
    if (!navigator.onLine) return;
    await flush();
    try {
      const r = await fetch(`/api/requests?trip=${tripId}`, { cache: "no-store" });
      if (r.status === 409) { setNeeds014(true); return; }
      if (!r.ok) return;
      const j = (await r.json()) as { requests?: FriendRequest[] };
      setList(j.requests ?? []);
      setNeeds014(false);
      try { localStorage.setItem(listKey(tripId), JSON.stringify(j.requests ?? [])); } catch { /* full */ }
    } catch { /* no signal */ }
  }, [tripId, flush]);

  useEffect(() => {
    if (!online) return;
    void load();
    const id = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 20_000);
    const vis = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", vis);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", vis); };
  }, [online, load]);

  const markAdded = (requestId: string, expenseId: string) => {
    const m = readMap(tripId);
    m[requestId] = expenseId;
    writeMap(tripId, m);
    setAdded({ ...m });
    // The expense syncs in a moment; try now and again shortly.
    setTimeout(() => void flush(), 1500);
    setTimeout(() => void load(), 6000);
  };
  const reject = async (requestId: string) => {
    const r = await fetch("/api/requests", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ trip: tripId, request: requestId, action: "reject" }) }).catch(() => null);
    if (!r) { toast("Needs signal. Try again."); return false; }
    if (!r.ok && r.status !== 409) { toast(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Couldn't do that."); return false; }
    setList((l) => l.map((x) => (x.id === requestId ? { ...x, status: "rejected" } : x)));
    return true;
  };

  const pending = list.filter((x) => x.status === "pending" && !added[x.id]);
  return { pending, waitingSync: Object.keys(added).length, needs014, markAdded, reject, reload: load };
}

export function FriendRequestsBanner({ trip, members, allMembers, wallets, topups, expenses, lastExpense, online }: {
  trip: LocalTrip; members: LocalMember[]; allMembers: LocalMember[]; wallets: LocalWallet[]; topups: LocalTopup[]; expenses: LocalExpense[];
  lastExpense: LocalExpense | null; online: boolean;
}) {
  const { pending, waitingSync, markAdded, reject } = useFriendRequests(trip.id, online && !!trip.shareToken);
  const [open, setOpen] = useState(false);
  const [reviewing, setReviewing] = useState<FriendRequest | null>(null);
  const nameOf = (id: string) => { const m = allMembers.find((x) => x.id === id); return m?.isOwner ? "You" : m?.displayName ?? "Someone"; };
  const prefill: ExpensePrefill | null = useMemo(() => reviewing ? {
    amount: toDecimalString(BigInt(reviewing.amount_minor), reviewing.currency).replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1"),
    currency: reviewing.currency, title: reviewing.title, category: reviewing.category, date: reviewing.local_date,
    payerId: reviewing.payer_id, splitIds: reviewing.split_ids ?? [],
    notes: [reviewing.note, `Sent by ${nameOf(reviewing.member_id)}`].filter(Boolean).join(" · ").slice(0, 500),
  } : null, [reviewing]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!pending.length && !waitingSync) return null;
  const n = pending.length;
  return (
    <>
      {n ? (
        <button className="mb-3 flex w-full items-center gap-3 rounded-xl border border-[var(--accent)] bg-card p-3 text-left text-[14px]" onClick={() => setOpen(true)}>
          <Inbox size={17} className="shrink-0 text-[var(--accent)]" />
          <span className="flex-1">{n === 1 ? "1 expense from a friend to review" : `${n} expenses from friends to review`}</span>
          <span className="font-semibold text-brand">Review</span>
        </button>
      ) : null}
      {waitingSync ? <p className="mb-3 px-1 text-[12px] text-muted">{waitingSync === 1 ? "1 friend's expense is" : `${waitingSync} friends' expenses are`} added here and will show as added to them once synced.</p> : null}
      <Sheet open={open && !reviewing} onClose={() => setOpen(false)} title="From friends">
        {pending.length === 0 ? <p className="text-muted">Nothing waiting.</p> : (
          <ul className="space-y-3">
            {pending.map((r) => (
              <li key={r.id} className="rounded-xl border border-line bg-card p-3" aria-label={`${r.title} from ${nameOf(r.member_id)}`}>
                <div className="flex items-start justify-between gap-3">
                  <span className="min-w-0">
                    <span className="block font-semibold">{r.title}</span>
                    <span className="block text-[13px] text-muted">{categoryOf(r.category).label} · {new Date(`${r.local_date}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" })} · from {nameOf(r.member_id)}</span>
                  </span>
                  <Money minor={BigInt(r.amount_minor)} currency={r.currency} className="num shrink-0 font-bold" />
                </div>
                <p className="mt-1 text-[13px]">{nameOf(r.payer_id)} paid · split {r.split_ids?.length ? r.split_ids.map((id) => nameOf(id).split(/\s+/)[0]).join(", ") : "with everyone"}</p>
                {r.note ? <p className="mt-1 text-[13px] text-muted">“{r.note}”</p> : null}
                <div className="mt-3 grid grid-cols-2 gap-2">
                  <button className="btn btn-quiet" onClick={() => { if (window.confirm(`Not add "${r.title}"? ${nameOf(r.member_id)} will see it wasn't added.`)) void reject(r.id); }}>Not adding</button>
                  <button className="btn btn-primary" onClick={() => setReviewing(r)}>Review &amp; add</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Sheet>
      <ExpenseSheet open={!!reviewing} onClose={() => setReviewing(null)} trip={trip} members={members} allMembers={allMembers}
        expense={null} lastExpense={lastExpense} wallets={wallets} topups={topups} expenses={expenses}
        prefill={prefill} heading={reviewing ? `Add ${nameOf(reviewing.member_id).split(/\s+/)[0]}'s expense` : undefined}
        onSaved={(id) => { if (reviewing) markAdded(reviewing.id, id); }} />
    </>
  );
}
