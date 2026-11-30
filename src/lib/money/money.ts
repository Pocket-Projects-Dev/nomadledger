import Decimal from "decimal.js";
import { exponentOf } from "./currencies.ts";

/** Hard ceiling so amounts always survive a round-trip through JSON numbers. */
export const MAX_ABS_MINOR = 9_000_000_000_000_000n;

const D = Decimal.clone({ precision: 60, rounding: Decimal.ROUND_HALF_EVEN });

export function assertSafe(minor: bigint): bigint {
  if (minor > MAX_ABS_MINOR || minor < -MAX_ABS_MINOR) {
    throw new RangeError(`Amount out of range: ${minor}`);
  }
  return minor;
}

/**
 * Parse what a person typed ("1,250.5", "1250", "0.333") into minor units.
 * Extra decimals beyond the currency's exponent are rounded half-even.
 * Returns null for anything that isn't a plain non-negative number.
 */
export function parseAmount(input: string, currency: string): bigint | null {
  const cleaned = input.replace(/[,\s_]/g, "");
  if (!/^\d*\.?\d*$/.test(cleaned) || cleaned === "" || cleaned === ".") return null;
  const exp = exponentOf(currency);
  const minor = new D(cleaned).mul(new D(10).pow(exp)).toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN);
  const value = BigInt(minor.toFixed(0));
  if (value > MAX_ABS_MINOR) return null;
  return value;
}

/** Minor units → plain decimal string with exactly the currency's decimals, e.g. 123456n INR → "1234.56". */
export function toDecimalString(minor: bigint, currency: string): string {
  const exp = exponentOf(currency);
  const negative = minor < 0n;
  const abs = negative ? -minor : minor;
  const s = abs.toString().padStart(exp + 1, "0");
  const whole = exp === 0 ? s : s.slice(0, s.length - exp);
  const frac = exp === 0 ? "" : s.slice(s.length - exp);
  return `${negative ? "-" : ""}${whole}${exp === 0 ? "" : "." + frac}`;
}

/** Human formatting with the currency symbol, e.g. "₹1,234.56". */
export function formatMoney(minor: bigint, currency: string, locale = "en-IN"): string {
  const exp = exponentOf(currency);
  const value = Number(toDecimalString(minor, currency));
  try {
    return new Intl.NumberFormat(locale, {
      style: "currency",
      currency,
      minimumFractionDigits: exp,
      maximumFractionDigits: exp,
    }).format(value);
  } catch {
    return `${currency} ${toDecimalString(minor, currency)}`;
  }
}

/**
 * Convert minor units between currencies with a decimal rate
 * (1 unit of `from` = `rate` units of `to`). Rounds half-even once.
 */
export function convertMinor(minor: bigint, from: string, to: string, rate: string): bigint {
  if (from.toUpperCase() === to.toUpperCase()) return minor;
  const r = new D(rate);
  if (!r.isFinite() || r.lte(0)) throw new RangeError(`Invalid rate: ${rate}`);
  const shift = exponentOf(to) - exponentOf(from);
  const out = new D(minor.toString()).mul(r).mul(new D(10).pow(shift)).toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN);
  return assertSafe(BigInt(out.toFixed(0)));
}

/** Normalise a rate to a canonical string with at most 12 significant digits. */
export function normaliseRate(rate: string | number): string {
  const r = new D(rate);
  if (!r.isFinite() || r.lte(0)) throw new RangeError(`Invalid rate: ${rate}`);
  return r.toSignificantDigits(12).toString();
}

export const toMinor = (s: string | number | bigint): bigint => BigInt(typeof s === "number" ? Math.trunc(s) : s);

/** Effective rate from what was actually charged: (charged in `to`) / (original in `from`). */
export function rateFromAmounts(originalMinor: bigint, from: string, chargedMinor: bigint, to: string): string {
  if (originalMinor <= 0n || chargedMinor <= 0n) throw new RangeError("Both amounts must be positive");
  const orig = new D(originalMinor.toString()).div(new D(10).pow(exponentOf(from)));
  const charged = new D(chargedMinor.toString()).div(new D(10).pow(exponentOf(to)));
  return charged.div(orig).toSignificantDigits(12).toString();
}
