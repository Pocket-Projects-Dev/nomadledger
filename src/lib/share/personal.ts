"use client";
import { useEffect, useState } from "react";
import { getMeta, setMeta } from "../local/db";

/**
 * Each friend's own link carries a key made on the server (see lib/share/keys.ts). The owner's app
 * fetches the keys once when online and keeps them, so links can be sent with no signal too.
 */
type Stored = { token: string; keys: Record<string, string> };
const metaKey = (tripId: string) => `personal-keys:${tripId}`;

export function usePersonalKeys(tripId: string, shareToken: string | null, memberIds: string[]): Record<string, string> | null {
  const [keys, setKeys] = useState<Record<string, string> | null>(null);
  const idsKey = [...memberIds].sort().join(",");
  useEffect(() => {
    let alive = true;
    if (!shareToken) { setKeys(null); return; }
    const ids = idsKey ? idsKey.split(",") : [];
    const complete = (k: Record<string, string> | null) => !!k && ids.every((id) => k[id]);
    void (async () => {
      const cached = await getMeta<Stored>(metaKey(tripId));
      let have = cached && cached.token === shareToken ? cached.keys : null;
      if (alive && have) setKeys(have);
      // People just added may not be on the server yet: ask again a few times until everyone has a key.
      for (let attempt = 0; alive && !complete(have) && attempt < 6; attempt++) {
        if (attempt) await new Promise((r) => setTimeout(r, 4000));
        if (typeof navigator !== "undefined" && !navigator.onLine) continue;
        try {
          const res = await fetch(`/api/share/keys?trip=${tripId}`, { cache: "no-store" });
          if (!res.ok) continue;
          const body = (await res.json()) as Stored;
          if (body.token !== shareToken) continue; // the link changed on another device; wait for sync
          have = { ...(have ?? {}), ...body.keys };
          await setMeta(metaKey(tripId), { token: shareToken, keys: have });
          if (alive) setKeys(have);
        } catch { /* offline: links go out without keys until next time */ }
      }
    })();
    return () => { alive = false; };
  }, [tripId, shareToken, idsKey]);
  return keys;
}
