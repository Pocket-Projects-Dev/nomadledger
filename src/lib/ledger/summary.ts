import type { LocalExpense, LocalMember, LocalSettlement, LocalTrip } from "../local/types.ts";
import { computeBalances, directDebts, type LedgerExpense, type LedgerSettlement } from "./balances.ts";
import { steadyPlan, type Transfer } from "./simplify.ts";
import { sharesFromStrings } from "./split.ts";

export type TripSummary = {
  owner: LocalMember | undefined;
  balances: Record<string, bigint>;
  ownerBalance: bigint;
  totalSpent: bigint;
  transfers: Transfer[];
  settled: boolean;
};

/**
 * `pooled` are extra person-to-person transfers, such as top-ups of a shared card (see wallets.ts).
 * `partners` maps each person in a couple to their partner: partners settle with each other first.
 */
export function summarise(trip: LocalTrip, members: LocalMember[], expenses: LocalExpense[], settlements: LocalSettlement[], pooled: LedgerSettlement[] = [], partners: Record<string, string> = {}): TripSummary {
  const live = expenses.filter((e) => !e.deleted);
  const ledgerExp: LedgerExpense[] = live.map((e) => ({ payerId: e.payerMemberId, baseAmount: BigInt(e.baseAmount), shares: sharesFromStrings(e.shares) }));
  const ledgerSet: LedgerSettlement[] = [
    ...settlements.filter((s) => !s.deleted).map((s) => ({ fromId: s.fromMemberId, toId: s.toMemberId, amount: BigInt(s.amount) })),
    ...pooled,
  ];
  const ids = members.map((m) => m.id);
  const balances = computeBalances(ids, ledgerExp, ledgerSet);
  const owner = members.find((m) => m.isOwner);
  // Fewest payments (v20): planned on what's still owed, so nobody who's owed money pays; a
  // recorded payment only shrinks its own line. The expenses-only balances pick who pays whom.
  const transfers = trip.simplifyDebts
    ? steadyPlan(balances, computeBalances(ids, ledgerExp, pooled), partners)
    : directDebts(ledgerExp, ledgerSet);
  const totalSpent = live.reduce((s, e) => s + BigInt(e.baseAmount), 0n);
  return {
    owner,
    balances,
    ownerBalance: owner ? balances[owner.id] ?? 0n : 0n,
    totalSpent,
    transfers,
    settled: live.length > 0 && Object.values(balances).every((v) => v === 0n),
  };
}
