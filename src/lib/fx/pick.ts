"use client";
import { ensureRate } from "./client";
import type { FxMethod } from "../local/types";

/** The rate to use for a quick or imported expense: same currency, the card's load rate, or the day's rate. */
export async function pickRate(input: { currency: string; baseCurrency: string; date: string; cardCurrency?: string | null; cardRate?: string | null }):
  Promise<{ fxRate: string; fxRateDate: string | null; fxMethod: FxMethod; fxRefRate: string | null } | null> {
  if (input.currency === input.baseCurrency) return { fxRate: "1", fxRateDate: null, fxMethod: "same", fxRefRate: null };
  const day = await ensureRate(input.currency, input.baseCurrency, input.date);
  if (input.cardRate && input.cardCurrency === input.currency) {
    return { fxRate: input.cardRate, fxRateDate: input.date, fxMethod: "manual", fxRefRate: day?.method === "daily" ? day.rate : null };
  }
  if (!day) return null;
  return { fxRate: day.rate, fxRateDate: day.rateDate, fxMethod: day.method, fxRefRate: null };
}
