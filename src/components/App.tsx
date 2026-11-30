"use client";
import { useCallback, useEffect, useState } from "react";
import { Settings as SettingsIcon } from "lucide-react";
import { getBrowserSupabase } from "@/lib/supabase/client";
import { clearLocalData, getDb, getMeta, setMeta } from "@/lib/local/db";
import { getProfile, saveProfile } from "@/lib/local/repo";
import { syncEngine } from "@/lib/sync/engine";
import { Login } from "./Login";
import { TripsList } from "./TripsList";
import { TripView } from "./TripView";
import { SettingsSheet } from "./Settings";
import { SyncPill } from "./SyncCenter";
import { InstallBanner } from "./InstallBanner";
import { Toaster } from "./ui";
import { navigate } from "./nav";

type Auth = { status: "loading" } | { status: "signed_out"; message?: string } | { status: "ready"; userId: string; email: string };
type Session = { userId: string; email: string };

function useHashRoute(): string[] {
  const read = () => (typeof window === "undefined" ? [] : window.location.hash.replace(/^#\/?/, "").split("/").filter(Boolean));
  const [parts, setParts] = useState<string[]>(read);
  useEffect(() => {
    const on = () => setParts(read());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return parts;
}

export default function App() {
  const [auth, setAuth] = useState<Auth>({ status: "loading" });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const route = useHashRoute();

  const adopt = useCallback(async (userId: string, email: string): Promise<boolean> => {
    const cached = await getMeta<Session>("session");
    if (cached && cached.userId !== userId) {
      const pending = await getDb().outbox.count();
      if (pending > 0) {
        setAuth({ status: "signed_out", message: `This device still has ${pending} unsynced change(s) from ${cached.email}. Sign in as that account first so nothing is lost.` });
        await getBrowserSupabase().auth.signOut();
        return false;
      }
      await clearLocalData();
    }
    await setMeta("session", { userId, email });
    const profile = await getProfile();
    if (!profile.displayName) await saveProfile({ ...profile, displayName: email.split("@")[0] });
    setAuth({ status: "ready", userId, email });
    return true;
  }, []);

  useEffect(() => {
    let unsub: (() => void) | undefined;
    (async () => {
      // Keep this device's data even under storage pressure (Safari honours it for Home Screen apps).
      navigator.storage?.persist?.().catch(() => undefined);
      if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => undefined);

      const supabase = getBrowserSupabase();
      const cached = await getMeta<Session>("session");
      const { data } = await supabase.auth.getSession(); // reads local storage; works offline
      const user = data.session?.user;
      if (user) await adopt(user.id, user.email ?? cached?.email ?? "");
      else if (cached) setAuth({ status: "ready", userId: cached.userId, email: cached.email }); // offline-capable
      else setAuth({ status: "signed_out" });

      const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
        if (event === "SIGNED_IN" && session?.user) {
          void adopt(session.user.id, session.user.email ?? "").then((ok) => { if (ok) syncEngine.requestSync(0); });
        }
      });
      unsub = () => sub.subscription.unsubscribe();
    })();
    return () => unsub?.();
  }, [adopt]);

  useEffect(() => {
    if (auth.status === "ready") void syncEngine.start();
  }, [auth.status]);

  if (auth.status === "loading") {
    return <div className="grid min-h-dvh place-items-center text-muted">Opening your trips…</div>;
  }
  if (auth.status === "signed_out") {
    return (
      <>
        <Login notice={auth.message} />
        <Toaster />
      </>
    );
  }

  const tripId = route[0] === "trip" ? route[1] : null;

  return (
    <div className="mx-auto min-h-dvh max-w-[560px] pb-28">
      <header className="sticky top-0 z-20 flex items-center justify-between gap-3 bg-surface/90 px-4 py-3 backdrop-blur">
        <button className="display text-[19px] font-extrabold tracking-tight" onClick={() => navigate("/")} aria-label="All trips">
          NomadLedger
        </button>
        <div className="flex items-center gap-2">
          <SyncPill />
          <button className="grid size-9 place-items-center rounded-full border border-line bg-card" onClick={() => setSettingsOpen(true)} aria-label="Settings">
            <SettingsIcon size={17} />
          </button>
        </div>
      </header>
      <InstallBanner />
      {tripId ? <TripView tripId={tripId} /> : <TripsList />}
      <SettingsSheet open={settingsOpen} onClose={() => setSettingsOpen(false)} email={auth.email} onSignedOut={() => setAuth({ status: "signed_out" })} />
      <Toaster />
    </div>
  );
}
