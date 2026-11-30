import { parseAmount } from "../money/money.ts";
import type { Transfer } from "../ledger/simplify.ts";

export const CLAIM_LIMITS = { pendingPerTrip: 30, perPersonPerHour: 5 };

/**
 * Checks a friend's "I've paid" before it's stored. It never moves money by itself: the owner
 * confirms it in the app. Still, it must name a real debt, so a leaked link can't be used to
 * file nonsense.
 */
export function validateClaim(input: {
  fromId: string; toId: string; amount: string; currency: string;
  memberIds: Set<string>; transfers: Transfer[];
}): { ok: true; amount: bigint } | { ok: false; error: string } {
  const { fromId, toId } = input;
  if (!input.memberIds.has(fromId) || !input.memberIds.has(toId) || fromId === toId) {
    return { ok: false, error: "That payment doesn't match anyone in this trip." };
  }
  const minor = parseAmount(input.amount.trim(), input.currency);
  if (minor === null || minor <= 0n) return { ok: false, error: "Enter the amount you paid, like 1250." };
  const owed = input.transfers.find((t) => t.from === fromId && t.to === toId)?.amount ?? 0n;
  if (owed === 0n) return { ok: false, error: "There's nothing to pay this person right now." };
  if (minor > owed) return { ok: false, error: "That's more than you owe them. Enter the amount you actually paid." };
  return { ok: true, amount: minor };
}
