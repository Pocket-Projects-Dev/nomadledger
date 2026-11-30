"use client";
import { getDb } from "../local/db";
import type { FxMethod } from "../local/types";

export type RateResult = { rate: string; rateDate: string | null; method: FxMethod };

/**
 * Rate for 1 `from` in `to` on `date`.
 * Online: the official daily rate (cached on the device).
 * Offline: the newest cached rate for that pair, marked provisional.
 * Nothing cached: null, and the person enters a rate manually.
 */
export async function ensureRate(from: string, to: string, date: string): Promise<RateResult | null> {
  if (from === to) return { rate: "1", rateDate: null, method: "same" };
  const db = getDb();
  const pair = `${from}-${to}`;
  const key = `${pair}-${date}`;

  const cached = await db.fx.get(key);
  if (cached) return { rate: cached.rate, rateDate: cached.rateDate, method: "daily" };

  if (navigator.onLine) {
    try {
      const ctrl = new AbortController();
      const timeout = setTimeout(() => ctrl.abort(), 6000);
      const res = await fetch(`/api/fx?from=${from}&to=${to}&date=${date}`, { signal: ctrl.signal, cache: "no-store" });
      clearTimeout(timeout);
      if (res.ok) {
        const body = (await res.json()) as { rate: string; rateDate: string };
        await db.fx.put({ key, pair, date, rate: body.rate, rateDate: body.rateDate, fetchedAt: new Date().toISOString() });
        return { rate: body.rate, rateDate: body.rateDate, method: "daily" };
      }
    } catch {
      /* fall through to the cache */
    }
  }

  const newest = await db.fx.where("pair").equals(pair).reverse().sortBy("date");
  if (newest.length > 0) return { rate: newest[0].rate, rateDate: newest[0].rateDate, method: "provisional" };
  return null;
}

/** Warm the cache for a trip's currencies while online, so offline entries have a rate to start from. */
export async function prefetchRates(base: string, currencies: string[], date: string): Promise<void> {
  if (!navigator.onLine) return;
  for (const c of [...new Set(currencies)].filter((c) => c !== base)) {
    await ensureRate(c, base, date);
  }
}
