"use client";
import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

/**
 * Keeps a friend's page live: while it's open and online, it checks every few seconds whether
 * anything in the trip changed (an expense, a payment, someone's tick) and reloads the page's data
 * in place when it did. Also checks the moment the phone comes back online or the tab comes back.
 */
export function GuestLive({ token, stamp, every = 8000 }: { token: string; stamp: string | null; every?: number }) {
  const router = useRouter();
  const last = useRef(stamp);
  useEffect(() => { last.current = stamp; }, [stamp]);
  useEffect(() => {
    if (stamp === null) return; // the database isn't on 011 yet: no live refresh
    let busy = false;
    const check = async () => {
      if (busy || document.visibilityState !== "visible" || !navigator.onLine) return;
      busy = true;
      try {
        const r = await fetch(`/g/${token}/state`, { cache: "no-store" });
        const j = (await r.json()) as { stamp: string | null };
        if (j.stamp && j.stamp !== last.current) { last.current = j.stamp; router.refresh(); }
      } catch { /* no signal: try again next time */ }
      busy = false;
    };
    const id = setInterval(() => void check(), every);
    const now = () => void check();
    window.addEventListener("online", now);
    window.addEventListener("nl:guest-sent", now);
    document.addEventListener("visibilitychange", now);
    return () => { clearInterval(id); window.removeEventListener("online", now); window.removeEventListener("nl:guest-sent", now); document.removeEventListener("visibilitychange", now); };
  }, [token, stamp, every, router]);
  return null;
}
