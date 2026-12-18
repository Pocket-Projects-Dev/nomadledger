import { v5 as uuidv5 } from "uuid";
import type { LocalClaim, LocalSettlement } from "../local/types.ts";

const NS = "3c9a1f4e-2b7d-4e0a-8f61-5d2c9b7a4e13";

/**
 * The payment a confirmed claim creates has the same id on every phone, so confirming the same
 * claim twice (a double tap, or you and an organiser on two phones) lands on one record instead
 * of counting the money twice.
 */
export const settlementIdForClaim = (claimId: string) => uuidv5(`claim:${claimId}`, NS);

/** The payment for a confirmed claim. Re-confirming after an undo brings the same record back. */
export function settlementForClaim(c: LocalClaim, existing: LocalSettlement | undefined, now: string, today: string): LocalSettlement {
  return {
    id: settlementIdForClaim(c.id), tripId: c.tripId, fromMemberId: c.fromMemberId, toMemberId: c.toMemberId, amount: c.amount,
    method: c.method, note: c.note ? `Confirmed: ${c.note}`.slice(0, 200) : "Confirmed from their page",
    localDate: existing?.localDate ?? today, version: existing?.version ?? 0, deleted: false,
    createdAt: existing?.createdAt ?? now, updatedAt: now,
  };
}

const DAY = 86_400_000;
const timeOf = (s: Pick<LocalSettlement, "createdAt">) => Date.parse(s.createdAt);
const close = (a: LocalSettlement, b: LocalSettlement, windowMs: number) => {
  const ta = timeOf(a), tb = timeOf(b);
  return Number.isNaN(ta) || Number.isNaN(tb) ? a.localDate === b.localDate : Math.abs(ta - tb) <= windowMs;
};

/**
 * Payments that look recorded twice: same payer, same receiver, same amount, within a day of an
 * earlier one. Maps each later payment's id to the earlier one it repeats. Only a hint: two real
 * payments of the same amount do happen.
 */
export function likelyDuplicates(settlements: LocalSettlement[], windowMs = DAY): Map<string, LocalSettlement> {
  const live = settlements.filter((s) => !s.deleted)
    .sort((a, b) => (timeOf(a) || 0) - (timeOf(b) || 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const out = new Map<string, LocalSettlement>();
  live.forEach((b, i) => {
    const a = live.slice(0, i).reverse()
      .find((x) => x.fromMemberId === b.fromMemberId && x.toMemberId === b.toMemberId && x.amount === b.amount && close(x, b, windowMs));
    if (a) out.set(b.id, a);
  });
  return out;
}

/** The latest payment already recorded for the same people and amount in the last day, if any. */
export function sameRecentPayment(settlements: LocalSettlement[], from: string, to: string, amount: bigint, now: number, windowMs = DAY): LocalSettlement | undefined {
  return settlements
    .filter((s) => !s.deleted && s.fromMemberId === from && s.toMemberId === to && BigInt(s.amount) === amount && now - timeOf(s) <= windowMs)
    .sort((a, b) => timeOf(b) - timeOf(a))[0];
}
