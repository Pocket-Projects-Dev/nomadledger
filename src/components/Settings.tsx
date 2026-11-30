"use client";
import { useEffect, useState } from "react";
import { getBrowserSupabase } from "@/lib/supabase/client";
import { clearLocalData, getDb } from "@/lib/local/db";
import { getProfile, saveMember, saveProfile } from "@/lib/local/repo";
import { syncEngine } from "@/lib/sync/engine";
import { COMMON_CURRENCIES } from "@/lib/money/currencies";
import { isValidUpiId } from "@/lib/upi";
import { Sheet, toast } from "./ui";

export function SettingsSheet({ open, onClose, email, onSignedOut }: { open: boolean; onClose: () => void; email: string; onSignedOut: () => void }) {
  const [name, setName] = useState("");
  const [upi, setUpi] = useState("");
  const [home, setHome] = useState("INR");
  const [persisted, setPersisted] = useState<boolean | null>(null);

  useEffect(() => {
    if (!open) return;
    void getProfile().then((p) => { setName(p.displayName); setUpi(p.upiId ?? ""); setHome(p.homeCurrency); });
    void navigator.storage?.persisted?.().then(setPersisted).catch(() => setPersisted(null));
  }, [open]);

  const upiOk = !upi.trim() || isValidUpiId(upi);

  async function save() {
    const profile = { displayName: name.trim() || email.split("@")[0], upiId: upi.trim() || null, homeCurrency: home };
    await saveProfile(profile);
    // Keep "you" up to date in every trip.
    const owners = await getDb().members.filter((m) => m.isOwner && !m.deleted).toArray();
    for (const m of owners) {
      if (m.displayName !== profile.displayName || m.upiId !== profile.upiId) {
        await saveMember({ id: m.id, tripId: m.tripId, displayName: profile.displayName, upiId: profile.upiId });
      }
    }
    toast("Saved");
    onClose();
  }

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
      <button className="btn btn-danger mt-4 w-full" onClick={() => void signOut()}>Sign out</button>
    </Sheet>
  );
}
