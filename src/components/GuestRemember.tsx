"use client";
import { useEffect } from "react";

/**
 * Remembers who's using this phone for this trip, so the plain trip link opens their own page next time.
 * The cookie only holds their place on the trip (no name, nothing secret) and is scoped to this trip's pages.
 */
export function GuestRemember({ token, meId, forget }: { token: string; meId: string | null; forget: boolean }) {
  useEffect(() => {
    const name = `nl_me_${token}`;
    const path = `/g/${token}`;
    if (forget) document.cookie = `${name}=; Path=${path}; Max-Age=0; SameSite=Lax`;
    else if (meId) document.cookie = `${name}=${meId}; Path=${path}; Max-Age=${60 * 60 * 24 * 120}; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
  }, [token, meId, forget]);
  return null;
}
