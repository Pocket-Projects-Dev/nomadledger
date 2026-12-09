"use client";
import { useEffect, useRef, useState } from "react";
import { Download, Upload } from "lucide-react";
import { getBrowserSupabase } from "@/lib/supabase/client";
import { clearLocalData, getDb, getMeta } from "@/lib/local/db";
import { exportBackup, getProfile, restoreBackup, saveMember, saveProfile } from "@/lib/local/repo";
import { backupSummary, parseBackup } from "@/lib/local/backup";
import { saveTextFile } from "@/lib/share/device";
import { syncEngine } from "@/lib/sync/engine";
import { COMMON_CURRENCIES } from "@/lib/money/currencies";
import { isValidUpiId } from "@/lib/upi";
import { Sheet, toast, useSubmit } from "./ui";
import { ownsTrip } from "@/lib/organisers";

export function SettingsSheet({ open, onClose, email, onSignedOut }: { open: boolean; onClose: () => void; email: string; onSignedOut: () => void }) {
  const [name, setName] = useState("");
  const [upi, setUpi] = useState("");
  const [home, setHome] = useState("INR");
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [lastBackup, setLastBackup] = useState<string | null>(null);
  const [busy, submit] = useSubmit();
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    void getProfile().then((p) => { setName(p.displayName); setUpi(p.upiId ?? ""); setHome(p.homeCurrency); });
    void navigator.storage?.persisted?.().then(setPersisted).catch(() => setPersisted(null));
    void getMeta<string>("lastBackupAt").then((v) => setLastBackup(v ?? null));
  }, [open]);

  const upiOk = !upi.trim() || isValidUpiId(upi);

  async function save() {
    const profile = { displayName: name.trim() || email.split("@")[0], upiId: upi.trim() || null, homeCurrency: home };
    await saveProfile(profile);
    // Keep "you" up to date in every trip you own. (An organiser's phone also holds the owner's
    // person for trips they help run; that one is the owner's, not yours.)
    const session = await getMeta<{ userId: string }>("session");
    const mine = new Set((await getDb().trips.toArray()).filter((t) => ownsTrip(t, session?.userId)).map((t) => t.id));
    const owners = await getDb().members.filter((m) => m.isOwner && !m.deleted && mine.has(m.tripId)).toArray();
    for (const m of owners) {
      if (m.displayName !== profile.displayName || m.upiId !== profile.upiId) {
        await saveMember({ id: m.id, tripId: m.tripId, displayName: profile.displayName, upiId: profile.upiId });
      }
    }
    toast("Saved");
    onClose();
  }

  // Synchronous up to the share call: phones only open the share sheet straight from a tap.
  function downloadBackup() {
    void exportBackup().then((b) => {
      setLastBackup(b.exportedAt);
      return saveTextFile(`nomadledger-backup-${b.exportedAt.slice(0, 10)}.json`, JSON.stringify(b, null, 1), "application/json");
    }).then(() => toast("Backup ready. Keep it somewhere other than this phone, like Drive or email."));
  }

  const restore = (file: File) => submit(async () => {
    const parsed = parseBackup(await file.text());
    if (!parsed.ok) { toast(parsed.error); return; }
    if (!window.confirm(`Restore ${backupSummary(parsed.backup)}?\n\nIt's put back on this phone and sent to the server again. Anything changed since the backup comes to you for review instead of being overwritten.`)) return;
    const n = await restoreBackup(parsed.backup);
    toast(`Restored ${n} items. Syncing now.`);
    onClose();
  });

  async function signOut() {
    const pending = await getDb().outbox.count();
    if (pending > 0) {
      toast(`${pending} change(s) haven't synced yet. Connect and sync before signing out.`);
      return;
    }
    if (!window.confirm("Sign out and remove your trips from this device? They stay safe on the server.")) return;
    syncEngine.stop();
    await getBrowserSupabase().auth.signOut();
    await clearLocalData();
    onClose();
    onSignedOut();
  }

  return (
    <Sheet open={open} onClose={onClose} title="Settings" footer={<button className="btn btn-primary w-full" disabled={!upiOk} onClick={() => void save()}>Save</button>}>
      <label className="label" htmlFor="s-name">Your name</label>
      <input id="s-name" className="field" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
      <label className="label mt-4" htmlFor="s-upi">Your UPI ID</label>
      <input id="s-upi" className="field" value={upi} onChange={(e) => setUpi(e.target.value)} placeholder="you@okicici" autoCapitalize="off" autoCorrect="off" />
      {!upiOk ? <p className="mt-1 text-[13px] text-danger">That doesn&apos;t look like a UPI ID.</p> : <p className="mt-1 text-[13px] text-muted">Friends pay you here from the shared link and WhatsApp requests.</p>}
      <label className="label mt-4" htmlFor="s-home">Default currency for new trips</label>
      <select id="s-home" className="field" value={home} onChange={(e) => setHome(e.target.value)}>
        {COMMON_CURRENCIES.map((c) => <option key={c.code} value={c.code}>{c.code} · {c.name}</option>)}
      </select>

      <div className="mt-6 rounded-xl bg-sunken p-3 text-[13px]">
        <p className="font-semibold">This device</p>
        <p className="mt-1 text-muted">Signed in as {email}.</p>
        <p className="mt-1 text-muted">
          {persisted === true ? "Storage is protected: the browser won't clear your trips." :
           persisted === false ? "Storage isn't protected yet. Install the app to your Home Screen so your trips can't be cleared." :
           "Storage protection status unknown on this browser."}
        </p>
      </div>
      <div className="mt-6">
        <p className="label">Backup</p>
        <p className="mb-2 text-[13px] text-muted">
          A file with all your trips, for you to keep. {lastBackup ? `Last one: ${new Date(lastBackup).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" })}.` : "You haven't made one yet."}
        </p>
        <div className="grid grid-cols-2 gap-2">
          <button className="btn btn-quiet" onClick={downloadBackup}><Download size={16} /> Download</button>
          <button className="btn btn-quiet" disabled={busy} onClick={() => fileRef.current?.click()}><Upload size={16} /> Restore</button>
        </div>
        <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" aria-label="Backup file to restore"
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void restore(f); }} />
      </div>
      <button className="btn btn-danger mt-6 w-full" onClick={() => void signOut()}>Sign out</button>
    </Sheet>
  );
}
