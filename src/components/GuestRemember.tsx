"use client";
import { useEffect } from "react";

/**
 * Remembers who's using this phone for this trip, so the plain trip link opens their own page next time.
 * The cookie holds their place on the trip and, from their own link, its key (so their private
 * documents keep opening). Scoped to this trip's pages; nothing else can read it.
 */
export function GuestRemember({ token, meId, personalKey, forget }: { token: string; meId: string | null; personalKey?: string | null; forget: boolean }) {
  useEffect(() => {
    const name = `nl_me_${token}`;
    const path = `/g/${token}`;
    if (forget) document.cookie = `${name}=; Path=${path}; Max-Age=0; SameSite=Lax`;
    else if (meId && !personalKey && document.cookie.split("; ").some((c) => c.startsWith(`${name}=${meId}.`))) return; // keep their key
    else if (meId) document.cookie = `${name}=${meId}${personalKey ? `.${personalKey}` : ""}; Path=${path}; Max-Age=${60 * 60 * 24 * 120}; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
  }, [token, meId, personalKey, forget]);
  return null;
}
