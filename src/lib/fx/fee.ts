import Decimal from "decimal.js";

/** The card's forex fee on top of the official rate: 83.2 at 413 bps (4.13%) is 86.636... */
export function withFee(rate: string, bps: number): string {
  return new Decimal(rate).mul(new Decimal(1).plus(new Decimal(bps).div(10_000))).toSignificantDigits(12).toFixed();
}

/** "3.5" with GST ticked becomes 413 bps (3.5% + 18% GST on the fee = 4.13%). */
export function effectiveBps(percent: string, addGst: boolean): number | null {
  const p = Number(percent.replace(",", "."));
  if (!Number.isFinite(p) || p < 0 || p > 20) return null;
  return Math.round(p * 100 * (addGst ? 1.18 : 1));
}

export const feeLabel = (bps: number) => `${(bps / 100).toFixed(2).replace(/\.?0+$/, "")}%`;
