import type { LocalExpense, LocalMember, LocalSettlement, LocalTrip } from "../local/types.ts";
import { computeBalances, directDebts, type LedgerExpense, type LedgerSettlement } from "./balances.ts";
import { settlePlan, type Payment, type Transfer } from "./simplify.ts";
import { sharesFromStrings } from "./split.ts";

export type TripSummary = {
  owner: LocalMember | undefined;
  balances: Record<string, bigint>;
  ownerBalance: bigint;
  totalSpent: bigint;
  transfers: Transfer[];
  settled: boolean;
};

/** `pooled` are extra person-to-person transfers, such as top-ups of a shared card (see wallets.ts). */
export function summarise(trip: LocalTrip, members: LocalMember[], expenses: LocalExpense[], settlements: LocalSettlement[], pooled: LedgerSettlement[] = []): TripSummary {
  const live = expenses.filter((e) => !e.deleted);
  const ledgerExp: LedgerExpense[] = live.map((e) => ({ payerId: e.payerMemberId, baseAmount: BigInt(e.baseAmount), shares: sharesFromStrings(e.shares) }));
  const payments: Payment[] = settlements.filter((s) => !s.deleted)
    .map((s) => ({ from: s.fromMemberId, to: s.toMemberId, amount: BigInt(s.amount), at: s.createdAt, id: s.id }));
  const ledgerSet: LedgerSettlement[] = [...payments.map((p) => ({ fromId: p.from, toId: p.to, amount: p.amount })), ...pooled];
  const ids = members.map((m) => m.id);
  const balances = computeBalances(ids, ledgerExp, ledgerSet);
  const owner = members.find((m) => m.isOwner);
  // Fewest payments: planned from expenses and card top-ups, so a recorded payment only shrinks its own line (v19).
  const transfers = trip.simplifyDebts
    ? settlePlan(computeBalances(ids, ledgerExp, pooled), payments, balances)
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
