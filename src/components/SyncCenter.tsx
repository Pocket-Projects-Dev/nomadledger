"use client";
import { useState, useSyncExternalStore } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { RefreshCw } from "lucide-react";
import { getDb, getMeta } from "@/lib/local/db";
import { discardRejected, resolveKeepMine, resolveUseServer, retryAllRejected, retryRejected } from "@/lib/local/repo";
import { syncEngine } from "@/lib/sync/engine";
import { Login } from "./Login";
import { Sheet, toast, useOnline } from "./ui";

const DAY = 86_400_000;

function useEngine() {
  return useSyncExternalStore(syncEngine.subscribe, syncEngine.getState, syncEngine.getState);
}

function ago(iso: string | null): string {
  if (!iso) return "never";
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return new Date(iso).toLocaleDateString("en-IN");
}

function useOutboxCounts() {
  return useLiveQuery(async () => {
    const db = getDb();
    const pending = await db.outbox.where("status").equals("pending").sortBy("createdAt");
    const [conflict, rejected] = await Promise.all([
      db.outbox.where("status").equals("conflict").count(),
      db.outbox.where("status").equals("rejected").count(),
    ]);
    return { pending: pending.length, oldest: pending[0]?.createdAt ?? null, conflict, rejected };
  }, []) ?? { pending: 0, oldest: null, conflict: 0, rejected: 0 };
}

export function SyncPill() {
  const engine = useEngine();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const counts = useOutboxCounts();
  const stale = counts.oldest !== null && Date.now() - new Date(counts.oldest).getTime() > DAY;

  const needs = counts.conflict + counts.rejected;
  let text: string; let color: string;
  if (needs > 0) { text = `${needs} need${needs === 1 ? "s" : ""} review`; color = "var(--owe)"; }
  else if (engine.status === "signed_out") { text = "Sign in to sync"; color = "var(--owe)"; }
  else if (stale) { text = `${counts.pending} unsynced for a day`; color = "var(--owe)"; }
  else if (!online || engine.status === "offline") { text = counts.pending ? `Offline · ${counts.pending} saved here` : "Offline"; color = "var(--muted)"; }
  else if (engine.status === "error") { text = "Sync paused"; color = "var(--owe)"; }
  else if (engine.status === "syncing") { text = counts.pending ? `Syncing ${counts.pending}` : "Syncing"; color = "var(--accent)"; }
  else if (counts.pending > 0 && engine.waiting > 0) { text = `${counts.pending} waiting`; color = "var(--accent)"; }
  else if (counts.pending > 0) { text = `Syncing ${counts.pending}`; color = "var(--accent)"; }
  else if (engine.notice) {
    // Setup warnings (database behind) vs. a note for you (e.g. no longer an organiser).
    text = /^Your database is on version/.test(engine.notice) ? "Synced · check setup" : "Synced · 1 note";
    color = "var(--owe)";
  }
  else { text = `Synced · ${ago(engine.lastSyncedAt)}`; color = "var(--owed)"; }

  return (
    <>
      <button className="pill" onClick={() => setOpen(true)} aria-label={`Sync status: ${text}. Open sync details.`}>
        <span className="dot" style={{ background: color }} />
        <span className="max-w-[160px] truncate">{text}</span>
      </button>
      <SyncSheet open={open} onClose={() => setOpen(false)} />
    </>
  );
}

const describe = (entity: string, data: unknown): string => {
  const d = (data ?? {}) as Record<string, unknown>;
  if (entity === "expense") return `Expense · ${String(d.title ?? "")}`;
  if (entity === "trip") return `Trip · ${String(d.name ?? "")}`;
  if (entity === "member") return `Person · ${String(d.displayName ?? "")}`;
  if (entity === "claim") return `Confirmation · ${String(d.status ?? "")}`;
  return "Payment";
};

function SyncSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const engine = useEngine();
  const online = useOnline();
  const counts = useOutboxCounts();
  const data = useLiveQuery(async () => {
    const db = getDb();
    const session = await getMeta<{ email: string }>("session");
    return { outbox: await db.outbox.orderBy("createdAt").toArray(), conflicts: await db.conflicts.toArray(), email: session?.email ?? "" };
  }, []);
  const outbox = data?.outbox ?? [];
  const conflicts = new Map((data?.conflicts ?? []).map((c) => [c.entityKey, c]));
  const stale = counts.oldest !== null && Date.now() - new Date(counts.oldest).getTime() > DAY;

  const headline =
    engine.status === "signed_out" ? "Your sign-in expired. Sign in again to sync; nothing on this device is lost." :
    !online ? "You're offline. Everything you do is saved on this device." :
    engine.status === "error" ? `Sync paused: ${engine.lastError ?? "server unreachable"} Retrying automatically.` :
    outbox.length === 0 ? "Everything is synced." :
    engine.waiting > 0 ? "Some changes are waiting for others to sync first. This sorts itself out." :
    "Changes are on their way.";

  return (
    <Sheet open={open} onClose={onClose} title="Sync">
      <div className="mb-4 rounded-xl bg-sunken p-3 text-[14px]">
        <p className="font-semibold">{headline}</p>
        <p className="mt-1 text-muted">Last synced {ago(engine.lastSyncedAt)}. On iPhone, sync runs while the app is open.</p>
        {stale ? <p className="mt-2 text-owe">Some changes have been on this phone only for over a day. Open the app on Wi-Fi or mobile data soon: a lost phone would take them with it.</p> : null}
        {engine.status !== "signed_out" ? (
          <button className="btn btn-quiet mt-3 w-full" disabled={!online || engine.status === "syncing"} onClick={() => syncEngine.requestSync(0)}>
            <RefreshCw size={16} className={engine.status === "syncing" ? "animate-spin" : ""} /> Sync now
          </button>
        ) : null}
      </div>

      {engine.notice ? <p className="mb-4 rounded-xl border border-line p-3 text-[13px] text-owe" role="status">{engine.notice}</p> : null}

      {engine.status === "signed_out" ? (
        <div className="mb-5 rounded-xl border border-line p-3">
          <Login variant="sheet" defaultEmail={data?.email ?? ""} />
        </div>
      ) : null}

      {counts.rejected > 1 ? (
        <button className="btn btn-quiet mb-3 w-full" onClick={() => void retryAllRejected().then((n) => toast(`Trying ${n} again`))}>
          Try all {counts.rejected} again
        </button>
      ) : null}

      {outbox.length === 0 ? null : (
        <ul className="space-y-2">
          {outbox.map((r) => {
            const c = conflicts.get(r.entityKey);
            const waiting = r.status === "pending" && r.lastError;
            return (
              <li key={r.entityKey} className="card p-3 text-[14px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate font-semibold">{describe(r.entity, r.data)}{r.deleted ? " (deleted)" : ""}</span>
                  <span className={`shrink-0 text-[12px] ${r.status === "pending" ? "text-muted" : "text-owe"}`}>
                    {r.status === "pending" ? (waiting ? "Waiting" : "Queued") : r.status === "conflict" ? "Changed elsewhere" : "Not accepted"}
                  </span>
                </div>
                {waiting ? <p className="mt-1 text-[13px] text-muted">{r.lastError}</p> : null}
                {r.status === "conflict" ? (
                  <div className="mt-2">
                    <p className="text-[13px] text-muted">
                      This was changed on another device{c?.serverRow ? `: the server has ${describe(r.entity, { title: c.serverRow.title, name: c.serverRow.name, displayName: c.serverRow.display_name })}` : ""}. Which version do you want?
                    </p>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <button className="btn btn-primary min-h-[38px] text-[14px]" onClick={() => void resolveKeepMine(r.entityKey)}>Keep this phone&apos;s</button>
                      <button className="btn btn-quiet min-h-[38px] text-[14px]" onClick={() => void resolveUseServer(r.entityKey)}>Use the other</button>
                    </div>
                  </div>
                ) : null}
                {r.status === "rejected" ? (
                  <div className="mt-2">
                    <p className="text-[13px] text-muted">{r.lastError}</p>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <button className="btn btn-quiet min-h-[38px] text-[14px]" onClick={() => void retryRejected(r.entityKey)}>Try again</button>
                      <button className="btn btn-danger min-h-[38px] text-[14px]" onClick={() => { if (window.confirm("Discard this change? It can't be undone.")) void discardRejected(r.entityKey); }}>Discard</button>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </Sheet>
  );
}
