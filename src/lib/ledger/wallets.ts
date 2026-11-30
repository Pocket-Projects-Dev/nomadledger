import Decimal from "decimal.js";
import { exponentOf } from "../money/currencies.ts";
import type { LocalExpense, LocalTopup, LocalWallet } from "../local/types.ts";
import type { LedgerSettlement } from "./balances.ts";

/**
 * Top-ups from anyone but the card's holder are money handed to the holder, so for balances they
 * behave exactly like payments (person → holder). The holder's own top-ups move nothing.
 */
export function topupTransfers(topups: LocalTopup[], wallets: LocalWallet[]): LedgerSettlement[] {
  const holder = new Map(wallets.map((w) => [w.id, w.holderMemberId]));
  return topups
    .filter((t) => !t.deleted && holder.has(t.walletId) && holder.get(t.walletId) !== t.memberId)
    .map((t) => ({ fromId: t.memberId, toId: holder.get(t.walletId)!, amount: BigInt(t.amount) }));
}

export type WalletState = {
  toppedUp: bigint; // trip currency
  spent: bigint; // trip currency, spends paid with the card
  left: bigint; // trip currency (negative = overspent)
  byMember: Array<{ memberId: string; amount: bigint }>;
  /** Average rate you paid to load the card (trip currency per 1 card unit), from top-ups that say what arrived. */
  cardRate: string | null;
  /** Roughly what's left on the card in its own currency, when the card isn't in the trip currency. */
  leftInCard: bigint | null;
  spendCount: number;
};

export function walletState(wallet: LocalWallet, topups: LocalTopup[], expenses: LocalExpense[], baseCurrency: string): WalletState {
  const tops = topups.filter((t) => !t.deleted && t.walletId === wallet.id);
  const spends = expenses.filter((e) => !e.deleted && e.walletId === wallet.id);
  const toppedUp = tops.reduce((s, t) => s + BigInt(t.amount), 0n);
  const spent = spends.reduce((s, e) => s + BigInt(e.baseAmount), 0n);
  const per = new Map<string, bigint>();
  for (const t of tops) per.set(t.memberId, (per.get(t.memberId) ?? 0n) + BigInt(t.amount));

  let cardRate: string | null = null;
  let leftInCard: bigint | null = null;
  if (wallet.currency !== baseCurrency) {
    const priced = tops.filter((t) => t.loadedAmount);
    const paid = priced.reduce((s, t) => s + BigInt(t.amount), 0n);
    const loaded = priced.reduce((s, t) => s + BigInt(t.loadedAmount!), 0n);
    if (paid > 0n && loaded > 0n) {
      // rate = (paid / 10^baseExp) / (loaded / 10^cardExp)
      const rate = new Decimal(paid.toString()).div(new Decimal(10).pow(exponentOf(baseCurrency)))
        .div(new Decimal(loaded.toString()).div(new Decimal(10).pow(exponentOf(wallet.currency))));
      cardRate = rate.toSignificantDigits(10).toString();
      leftInCard = BigInt(new Decimal((toppedUp - spent).toString())
        .div(new Decimal(10).pow(exponentOf(baseCurrency))).div(rate)
        .mul(new Decimal(10).pow(exponentOf(wallet.currency))).toDecimalPlaces(0, Decimal.ROUND_DOWN).toString());
    }
  }
  return {
    toppedUp, spent, left: toppedUp - spent,
    byMember: [...per.entries()].map(([memberId, amount]) => ({ memberId, amount })).sort((a, b) => (a.amount > b.amount ? -1 : 1)),
    cardRate, leftInCard, spendCount: spends.length,
  };
}
