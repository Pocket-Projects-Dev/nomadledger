import type { Transfer } from "./simplify.ts";
import type { LocalClaim } from "../local/types.ts";

/** Who still has to pay at the end of a trip, and whether it's time to nudge them. */
export type BoardRow = { from: string; to: string; amount: bigint; status: "unpaid" | "claimed"; nudge: boolean };

export function settleBoard(transfers: Transfer[], claims: LocalClaim[], closedAt: string | null, now: number, lastNudged: Record<string, string>): BoardRow[] {
  const days = (iso: string) => (now - Date.parse(iso)) / 86_400_000;
  return transfers.map((t) => {
    const claimed = claims.some((c) => c.status === "pending" && c.fromMemberId === t.from && c.toMemberId === t.to);
    const since = lastNudged[t.from] ?? closedAt;
    // Nudge 3 days after closing, then a week after the last nudge.
    const due = !claimed && !!since && (lastNudged[t.from] ? days(since) >= 4 : days(since) >= 3);
    return { from: t.from, to: t.to, amount: t.amount, status: claimed ? "claimed" : "unpaid", nudge: due };
  });
}
