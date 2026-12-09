"use client";
import { useEffect } from "react";

/**
 * Remembers who's using this phone for this trip after they open their own personal link or the
 * home-screen icon, so the plain trip link opens their page next time. Signing in with a date of
 * birth sets the same cookie from the server. Scoped to this trip's pages; nothing else can read it.
 */
export function GuestRemember({ token, meId, proofKey }: { token: string; meId: string | null; proofKey: string | null }) {
  useEffect(() => {
    if (!meId || !proofKey) return;
    const name = `nl_me_${token}`;
    const value = `${meId}.${proofKey}`;
    if (document.cookie.split("; ").some((c) => c === `${name}=${value}`)) return;
    document.cookie = `${name}=${value}; Path=/g/${token}; Max-Age=${60 * 60 * 24 * 120}; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
  }, [token, meId, proofKey]);
  return null;
}
