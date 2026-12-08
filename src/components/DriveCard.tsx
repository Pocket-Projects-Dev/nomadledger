"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { CircleCheck, Cloud, DatabaseBackup, FileSpreadsheet, FolderOpen, RefreshCw, Share2, TriangleAlert, Unplug } from "lucide-react";
import { syncEngine } from "@/lib/sync/engine";
import { getDb, getMeta, setMeta } from "@/lib/local/db";
import { exportBackup } from "@/lib/local/repo";
import { summarise } from "@/lib/ledger/summary";
import { topupTransfers } from "@/lib/ledger/wallets";
import { tripCsv } from "@/lib/export/csv";
import { categoryOf } from "./categories";
import { toast } from "./ui";
import { chip, useOnline } from "./PlanBits";

type Status =
  | { configured: false }
  | { configured: true; needsMigration: true }
  | { configured: true; connected: false; needsMigration?: undefined }
  | {
      configured: true; connected: true; needsMigration?: undefined; email: string | null; rootUrl: string | null; everyoneUrl: string | null;
      lastSyncAt: string | null; lastError: string | null; folders: Array<{ memberId: string; name: string; url: string }>;
    };
type Skip = { name: string; reason: string };
type Exports = { sheetUrl?: string; backupUrl?: string; at?: string; error?: string };
type FolderInfo = Record<string, { exists: boolean; shared: boolean; files: number }>;

/**
 * After a sync: the trip's expense sheet (the Insights CSV, as a Google Sheet) and your whole-account
 * backup file go to Backups/ in the trip's Drive folder. Built from this phone's copy, which includes
 * anything not yet sent to the server.
 */
async function pushExports(tripId: string): Promise<Exports> {
  const db = getDb();
  const [trip, members, expenses, settlements, wallets, topups] = await Promise.all([
    db.trips.get(tripId),
    db.members.where("tripId").equals(tripId).toArray(),
    db.expenses.where("tripId").equals(tripId).toArray(),
    db.settlements.where("tripId").equals(tripId).toArray(),
    db.wallets.where("tripId").equals(tripId).toArray(),
    db.topups.where("tripId").equals(tripId).toArray(),
  ]);
  if (!trip) return { error: "Trip not on this phone" };
  const summary = summarise(trip, members, expenses, settlements, topupTransfers(topups, wallets));
  const csv = tripCsv({ trip, members, expenses, settlements, wallets, topups, summary, categoryLabel: (c) => categoryOf(c).label });
  const backup = JSON.stringify(await exportBackup(), null, 1);
  const out: Exports = {};
  for (const [kind, content] of [["sheet", csv], ["backup", backup]] as const) {
    try {
      const res = await fetch("/api/drive/export", {
        method: "POST", headers: { "content-type": "application/json" }, cache: "no-store", credentials: "same-origin",
        body: JSON.stringify({ tripId, kind, content }),
      });
      const body = (await res.json().catch(() => ({}))) as { url?: string; at?: string; error?: string };
      if (!res.ok) { out.error = body.error === "reconnect" ? "Reconnect Drive" : body.error || `Backup failed (${res.status})`; continue; }
      if (kind === "sheet") out.sheetUrl = body.url; else out.backupUrl = body.url;
      out.at = body.at;
    } catch {
      out.error = "No signal for the Drive backup.";
    }
  }
  const prev = (await getMeta<Exports>(`driveExports:${tripId}`)) ?? {};
  const merged = { ...prev, ...Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined)) } as Exports;
  if (!out.error) delete merged.error;
  await setMeta(`driveExports:${tripId}`, merged);
  return merged;
}

const AUTO_AFTER_MS = 10 * 60 * 1000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function ago(iso: string | null): string {
  if (!iso) return "never";
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/**
 * Google Drive card at the top of Plan → Docs. Hidden unless the server has the Google settings
 * (so without them the app looks exactly like v10). Owner only: friends' pages never show it.
 */
export function DriveCard({ tripId }: { tripId: string }) {
  const online = useOnline();
  const [status, setStatus] = useState<Status | null>(null);
  const [syncing, setSyncing] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<Skip[]>([]);
  const [confirmOff, setConfirmOff] = useState(false);
  const [exportsInfo, setExportsInfo] = useState<Exports>({});
  const [folderInfo, setFolderInfo] = useState<FolderInfo | null>(null);
  const [folderLoading, setFolderLoading] = useState(false);
  const autoTried = useRef(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/drive/status?trip=${tripId}`, { cache: "no-store", credentials: "same-origin" });
      if (res.ok) setStatus((await res.json()) as Status);
    } catch { /* offline: keep what we have */ }
  }, [tripId]);

  // Coming back from Google: say how it went, then tidy the address bar.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const d = q.get("drive");
    if (!d) return;
    toast(d === "connected" ? "Google Drive connected. Syncing…" : q.get("msg") || "Drive wasn't connected.");
    history.replaceState(null, "", `${window.location.pathname}${window.location.hash}`);
  }, []);

  useEffect(() => { if (online) void load(); }, [online, load]);
  useEffect(() => { void getMeta<Exports>(`driveExports:${tripId}`).then((v) => setExportsInfo(v ?? {})); }, [tripId]);

  async function loadFolders() {
    if (folderInfo || folderLoading || !online) return;
    setFolderLoading(true);
    try {
      const res = await fetch(`/api/drive/folders?trip=${tripId}`, { cache: "no-store", credentials: "same-origin" });
      if (res.ok) setFolderInfo(((await res.json()) as { folders: FolderInfo }).folders);
    } catch { /* offline */ }
    setFolderLoading(false);
  }

  const sync = useCallback(async (auto = false) => {
    setSyncing("Syncing…");
    syncEngine.requestSync(0); // send this phone's changes first, so new files here go to Drive too
    let cursor: string | undefined;
    const total = { added: 0, updated: 0, uploaded: 0 };
    const skips: Skip[] = [];
    let error: string | null = null;
    let busyTries = 0;
    try {
      for (let round = 0; round < 40; round++) {
        const res = await fetch("/api/drive/sync", {
          method: "POST", headers: { "content-type": "application/json" }, cache: "no-store", credentials: "same-origin",
          body: JSON.stringify({ tripId, cursor }),
        });
        const body = (await res.json().catch(() => ({}))) as { busy?: boolean; error?: string; done?: boolean; cursor?: string; added?: number; updated?: number; uploaded?: number; skipped?: Skip[] };
        if (res.status === 409 && body.busy) {
          if (++busyTries > 6) { error = "Another sync is still running. Try again in a minute."; break; }
          await sleep(4000);
          continue;
        }
        if (!res.ok) { error = body.error === "reconnect" ? "reconnect" : body.error || `Sync failed (${res.status})`; break; }
        total.added += body.added ?? 0;
        total.updated += body.updated ?? 0;
        total.uploaded += body.uploaded ?? 0;
        skips.push(...(body.skipped ?? []));
        cursor = body.cursor;
        setSyncing(`Syncing… ${total.added + total.updated + total.uploaded} done`);
        if (body.done) break;
      }
    } catch {
      error = "No signal. Drive sync will try again when you open Docs online.";
    }
    const seen = new Set<string>();
    setSkipped(skips.filter((s) => { const k = `${s.name}|${s.reason}`; if (seen.has(k)) return false; seen.add(k); return true; }));
    setSyncing(null);
    const moved = total.added + total.updated + total.uploaded;
    if (moved) syncEngine.requestSync(0); // bring the new cards and files to this phone now
    if (!error) {
      setSyncing("Backing up to Drive…");
      setExportsInfo(await pushExports(tripId));
      setSyncing(null);
      setFolderInfo(null);
    }
    if (error === "reconnect") toast("Google Drive needs reconnecting.");
    else if (error) toast(error);
    else if (moved || !auto) {
      const parts = [total.added && `${total.added} added`, total.updated && `${total.updated} updated`, total.uploaded && `${total.uploaded} sent to Drive`].filter(Boolean);
      toast(parts.length ? `Drive: ${parts.join(", ")}` : "Drive: everything's in sync");
    }
    void load();
  }, [tripId, load]);

  // Opening Docs online syncs by itself when the last sync is over 10 minutes old.
  useEffect(() => {
    if (!status || !("connected" in status) || !status.connected || !online || autoTried.current || syncing) return;
    if (status.lastError === "reconnect") return;
    if (status.lastSyncAt && Date.now() - new Date(status.lastSyncAt).getTime() < AUTO_AFTER_MS) return;
    autoTried.current = true;
    void sync(true);
  }, [status, online, syncing, sync]);

  async function disconnect() {
    if (!confirmOff) { setConfirmOff(true); setTimeout(() => setConfirmOff(false), 5000); return; }
    setConfirmOff(false);
    try {
      const res = await fetch("/api/drive/disconnect", { method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ tripId }) });
      toast(res.ok ? "Drive disconnected. Synced documents stay in the app." : "Couldn't disconnect. Try again.");
    } catch { toast("Disconnecting needs signal."); }
    setSkipped([]);
    void load();
  }

  if (!status || !status.configured) return null;
  const connect = () => { window.location.href = `/api/drive/connect?trip=${tripId}`; };
  const head = (
    <div className="flex items-center gap-2">
      <Cloud size={18} className="shrink-0 text-brand" />
      <p className="display text-[17px] font-bold">Google Drive</p>
    </div>
  );

  if (status.needsMigration) {
    return (
      <section className="card p-4" aria-label="Google Drive">
        {head}
        <p className="mt-1 text-[14px] text-muted">Run <span className="font-semibold">012_drive_sync.sql</span> in the Supabase SQL Editor, then reopen Docs.</p>
      </section>
    );
  }

  if (!status.connected) {
    return (
      <section className="card p-4" aria-label="Google Drive">
        {head}
        <p className="mt-1 text-[14px] text-muted">
          Keep documents in a Drive folder too. Files dropped into Drive become documents here; files you add here go to Drive. Each person gets a folder you can share with them.
        </p>
        <button className="btn btn-primary mt-3 w-full" disabled={!online} onClick={connect}>Connect Google Drive</button>
        {!online ? <p className="mt-1 text-[13px] text-muted">Connecting needs signal.</p> : null}
      </section>
    );
  }

  const needsReconnect = status.lastError === "reconnect";
  return (
    <section className="card p-4" aria-label="Google Drive">
      {head}
      <p className="mt-1 text-[14px] text-muted">
        Connected as <span className="font-semibold text-ink">{status.email ?? "your Google account"}</span> · synced {ago(status.lastSyncAt)}
      </p>

      {needsReconnect ? (
        <div className="mt-3 rounded-xl border border-line p-3">
          <p className="flex items-center gap-1.5 text-[14px] font-semibold"><TriangleAlert size={15} className="text-danger" /> Reconnect Drive</p>
          <p className="mt-0.5 text-[13px] text-muted">Google no longer accepts the saved permission. Documents already synced still open as normal.</p>
          <button className="btn btn-primary mt-2 w-full" disabled={!online} onClick={connect}>Reconnect Google Drive</button>
        </div>
      ) : status.lastError ? (
        <p className="mt-2 flex items-start gap-1.5 text-[13px] text-danger"><TriangleAlert size={14} className="mt-0.5 shrink-0" /> {status.lastError}</p>
      ) : null}

      <div className="mt-3 flex flex-wrap gap-2">
        {status.rootUrl ? <a className={chip} href={status.rootUrl} target="_blank" rel="noreferrer"><FolderOpen size={14} /> Open folder</a> : null}
        <button className={chip} disabled={!online || !!syncing || needsReconnect} onClick={() => void sync(false)}>
          <RefreshCw size={14} className={syncing ? "animate-spin" : ""} /> {syncing ?? "Sync now"}
        </button>
      </div>

      {exportsInfo.sheetUrl || exportsInfo.backupUrl || exportsInfo.error ? (
        <div className="mt-3 rounded-xl border border-line p-2.5">
          <p className="text-[13px] text-muted">
            Backed up to Drive {ago(exportsInfo.at ?? null)} · in Backups/, never shared
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {exportsInfo.sheetUrl ? <a className={chip} href={exportsInfo.sheetUrl} target="_blank" rel="noreferrer"><FileSpreadsheet size={14} /> Expense sheet</a> : null}
            {exportsInfo.backupUrl ? <a className={chip} href={exportsInfo.backupUrl} target="_blank" rel="noreferrer"><DatabaseBackup size={14} /> Backup file</a> : null}
          </div>
          {exportsInfo.error ? <p className="mt-1.5 text-[13px] text-danger">{exportsInfo.error}</p> : null}
        </div>
      ) : null}

      {skipped.length ? (
        <details className="mt-3 rounded-xl border border-line p-2.5">
          <summary className="cursor-pointer text-[14px] font-semibold">{skipped.length} not synced</summary>
          <ul className="mt-1.5 space-y-1">
            {skipped.map((s, i) => (
              <li key={i} className="text-[13px]"><span className="font-medium">{s.name}</span> <span className="text-muted">· {s.reason}</span></li>
            ))}
          </ul>
        </details>
      ) : null}

      {status.folders.length ? (
        <details className="mt-3 rounded-xl border border-line p-2.5" onToggle={(e) => { if ((e.currentTarget as HTMLDetailsElement).open) void loadFolders(); }}>
          <summary className="cursor-pointer text-[14px] font-semibold">
            Folders to share ({folderInfo ? `${status.folders.filter((f) => folderInfo[f.memberId]?.shared).length} of ${status.folders.length} shared` : status.folders.length})
          </summary>
          <p className="mt-1 text-[13px] text-muted">
            Open each one in Drive and share it with that person&apos;s Gmail (Editor), so they can add their own files. Anything in a person&apos;s folder opens only for them in the app.
            <span className="font-semibold text-ink"> Never share the top folder:</span> it would show everyone&apos;s folders.
          </p>
          {folderLoading ? <p className="mt-1 text-[12px] text-muted">Checking who you&apos;ve shared with…</p> : null}
          <ul className="mt-2 space-y-1.5">
            {status.folders.map((f) => (
              <li key={f.memberId}>
                <a className="flex items-center gap-1.5 text-[14px] font-semibold text-brand" href={f.url} target="_blank" rel="noreferrer">
                  {folderInfo?.[f.memberId]?.shared ? <CircleCheck size={14} /> : <Share2 size={14} />}
                  {folderInfo?.[f.memberId]?.shared ? `${f.name}'s folder` : `Share this with ${f.name} in Drive`}
                </a>
                {folderInfo?.[f.memberId] ? (
                  <p className="pl-5 text-[12px] text-muted">
                    {folderInfo[f.memberId].shared ? "Shared" : "Not shared yet"} · {folderInfo[f.memberId].files} file{folderInfo[f.memberId].files === 1 ? "" : "s"}
                    {folderInfo[f.memberId].exists ? "" : " · folder missing: the next sync makes it again"}
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      <p className="mt-3 text-[12px] text-muted">
        Drive → app: Everyone/ opens for everyone; a person&apos;s folder for just them; other top-level files for you only (or the card with the same name). Removing a file on either side never removes it on the other.
      </p>
      <button className="btn btn-ghost mt-1 w-full text-[13px] text-muted" onClick={() => void disconnect()} disabled={!online}>
        <Unplug size={14} /> {confirmOff ? "Tap again to disconnect" : "Disconnect Drive"}
      </button>
    </section>
  );
}
