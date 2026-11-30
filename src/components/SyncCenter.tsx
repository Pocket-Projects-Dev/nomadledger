"use client";
import { useState, useSyncExternalStore } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { RefreshCw } from "lucide-react";
import { getDb } from "@/lib/local/db";
import { discardRejected, resolveKeepMine, resolveUseServer, retryRejected } from "@/lib/local/repo";
import { syncEngine } from "@/lib/sync/engine";
import { Sheet, useOnline } from "./ui";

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

export function SyncPill() {
  const engine = useEngine();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const counts = useLiveQuery(async () => {
    const db = getDb();
    const [pending, conflict, rejected] = await Promise.all([
      db.outbox.where("status").equals("pending").count(),
      db.outbox.where("status").equals("conflict").count(),
      db.outbox.where("status").equals("rejected").count(),
    ]);
    return { pending, conflict, rejected };
  }, []) ?? { pending: 0, conflict: 0, rejected: 0 };

  const needs = counts.conflict + counts.rejected;
  let text: string; let color: string;
  if (needs > 0) { text = `${needs} need${needs === 1 ? "s" : ""} review`; color = "var(--owe)"; }
  else if (!online || engine.status === "offline") { text = counts.pending ? `Offline · ${counts.pending} saved here` : "Offline"; color = "var(--muted)"; }
  else if (engine.status === "signed_out") { text = "Sign in to sync"; color = "var(--owe)"; }
  else if (engine.status === "syncing" || counts.pending > 0) { text = counts.pending ? `Syncing ${counts.pending}` : "Syncing"; color = "var(--accent)"; }
  else if (engine.status === "error") { text = "Sync paused"; color = "var(--owe)"; }
  else { text = `Synced · ${ago(engine.lastSyncedAt)}`; color = "var(--owed)"; }

  return (
    <>
      <button className="pill" onClick={() => setOpen(true)} aria-label={`Sync status: ${text}`}>
        <span className="dot" style={{ background: color }} />
        <span className="max-w-[150px] truncate">{text}</span>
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
  return "Payment";
};

function SyncSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const engine = useEngine();
  const online = useOnline();
  const data = useLiveQuery(async () => {
    const db = getDb();
    return { outbox: await db.outbox.orderBy("createdAt").toArray(), conflicts: await db.conflicts.toArray() };
  }, []);
  const outbox = data?.outbox ?? [];
  const conflicts = new Map((data?.conflicts ?? []).map((c) => [c.entityKey, c]));

  return (
    <Sheet open={open} onClose={onClose} title="Sync">
      <div className="mb-4 rounded-xl bg-sunken p-3 text-[14px]">
        <p className="font-semibold">
          {!online ? "You're offline. Everything you do is saved on this device." :
           engine.status === "signed_out" ? "Your session expired. Sign in again to sync; nothing on this device is lost." :
           engine.status === "error" ? `Sync paused: ${engine.lastError ?? "server unreachable"}. Retrying automatically.` :
           outbox.length === 0 ? "Everything is synced." : "Changes are on their way."}
        </p>
        <p className="mt-1 text-muted">Last synced {ago(engine.lastSyncedAt)}. On iPhone, sync runs while the app is open.</p>
        <button className="btn btn-quiet mt-3 w-full" disabled={!online || engine.status === "syncing"} onClick={() => syncEngine.requestSync(0)}>
          <RefreshCw size={16} className={engine.status === "syncing" ? "animate-spin" : ""} /> Sync now
        </button>
      </div>

      {outbox.length === 0 ? null : (
        <ul className="space-y-2">
          {outbox.map((r) => {
            const c = conflicts.get(r.entityKey);
            return (
              <li key={r.entityKey} className="card p-3 text-[14px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate font-semibold">{describe(r.entity, r.data)}{r.deleted ? " (deleted)" : ""}</span>
                  <span className={`shrink-0 text-[12px] ${r.status === "pending" ? "text-muted" : "text-owe"}`}>
                    {r.status === "pending" ? "Waiting" : r.status === "conflict" ? "Changed elsewhere" : "Not accepted"}
                  </span>
                </div>
                {r.status === "conflict" ? (
                  <div className="mt-2">
                    <p className="text-[13px] text-muted">
                      This was changed on another device{c?.serverRow ? `: server has ${describe(r.entity, { title: c.serverRow.title, name: c.serverRow.name, displayName: c.serverRow.display_name })}` : ""}. Which version do you want?
                    </p>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <button className="btn btn-primary min-h-[38px] text-[14px]" onClick={() => void resolveKeepMine(r.entityKey)}>Keep this device&apos;s</button>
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
