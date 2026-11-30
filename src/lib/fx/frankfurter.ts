import "server-only";
import { normaliseRate } from "../money/money.ts";

const API = "https://api.frankfurter.dev/v2";

/** Daily reference rate: 1 `from` = rate `to`. Past dates are cached for 30 days, today's for an hour. */
export async function fetchRate(from: string, to: string, date: string | null): Promise<{ rate: string; rateDate: string }> {
  const today = new Date().toISOString().slice(0, 10);
  const useDate = date && date < today ? date : null;
  const url = `${API}/rate/${from.toLowerCase()}/${to.toLowerCase()}${useDate ? `?date=${useDate}` : ""}`;
  const res = await fetch(url, { next: { revalidate: useDate ? 2_592_000 : 3600 } });
  if (!res.ok) throw new Error(`Rate lookup failed (${res.status})`);
  const body = (await res.json()) as { rate?: number | string; date?: string };
  if (body.rate === undefined || body.rate === null) throw new Error("Rate missing in response");
  return { rate: normaliseRate(body.rate), rateDate: body.date ?? useDate ?? today };
}
