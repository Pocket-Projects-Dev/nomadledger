/**
 * Deterministic splitting. Every split type reduces to weights, and weights
 * are allocated with the largest-remainder method. Ties go to the member
 * with the smallest id, so the same input always gives the same output.
 */

export type SplitSpec =
  | { type: "equal"; members: string[] }
  | { type: "exact"; amounts: Record<string, string> } // minor units in the ORIGINAL currency
  | { type: "percent"; bps: Record<string, number> } // basis points, must total 10000
  | { type: "shares"; shares: Record<string, number> }; // positive integers

export type Shares = Record<string, bigint>;

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function allocate(total: bigint, weights: Array<{ id: string; weight: bigint }>): Shares {
  if (total < 0n) throw new RangeError("total must be non-negative");
  const entries = weights.filter((w) => w.weight > 0n).sort((a, b) => byId(a.id, b.id));
  if (entries.length === 0) throw new RangeError("at least one positive weight is required");
  const totalWeight = entries.reduce((s, w) => s + w.weight, 0n);

  const rows = entries.map((w) => {
    const numerator = total * w.weight;
    return { id: w.id, floor: numerator / totalWeight, rem: numerator % totalWeight };
  });
  let leftover = total - rows.reduce((s, r) => s + r.floor, 0n);
  const order = [...rows].sort((a, b) => (a.rem === b.rem ? byId(a.id, b.id) : a.rem > b.rem ? -1 : 1));
  const bonus = new Set<string>();
  for (const r of order) {
    if (leftover <= 0n) break;
    bonus.add(r.id);
    leftover -= 1n;
  }
  const out: Shares = {};
  for (const r of rows) out[r.id] = r.floor + (bonus.has(r.id) ? 1n : 0n);
  return out;
}

/** Returns a human-readable problem with the split, or null if it's valid. */
export function validateSplit(spec: SplitSpec, originalAmount: bigint): string | null {
  switch (spec.type) {
    case "equal":
      return spec.members.length > 0 ? null : "Pick at least one person";
    case "exact": {
      const vals = Object.values(spec.amounts).map((v) => BigInt(v));
      if (vals.some((v) => v < 0n)) return "Amounts can't be negative";
      const sum = vals.reduce((s, v) => s + v, 0n);
      if (sum !== originalAmount) return sum < originalAmount ? "Some of the amount is still unassigned" : "Assigned more than the total";
      return vals.some((v) => v > 0n) ? null : "Assign the amount to someone";
    }
    case "percent": {
      const vals = Object.values(spec.bps);
      if (vals.some((v) => !Number.isInteger(v) || v < 0)) return "Percentages must be positive";
      const sum = vals.reduce((s, v) => s + v, 0);
      return sum === 10000 ? null : "Percentages must add up to 100%";
    }
    case "shares": {
      const vals = Object.values(spec.shares);
      if (vals.some((v) => !Number.isInteger(v) || v < 0)) return "Shares must be whole numbers";
      return vals.some((v) => v > 0) ? null : "Give at least one person a share";
    }
  }
}

/** Split the BASE-currency amount according to the spec. */
export function computeShares(baseAmount: bigint, spec: SplitSpec, originalAmount: bigint): Shares {
  const problem = validateSplit(spec, originalAmount);
  if (problem) throw new RangeError(problem);
  switch (spec.type) {
    case "equal":
      return allocate(baseAmount, [...new Set(spec.members)].map((id) => ({ id, weight: 1n })));
    case "exact":
      return allocate(baseAmount, Object.entries(spec.amounts).map(([id, v]) => ({ id, weight: BigInt(v) })));
    case "percent":
      return allocate(baseAmount, Object.entries(spec.bps).map(([id, v]) => ({ id, weight: BigInt(v) })));
    case "shares":
      return allocate(baseAmount, Object.entries(spec.shares).map(([id, v]) => ({ id, weight: BigInt(v) })));
  }
}

export function participantsOf(spec: SplitSpec): string[] {
  switch (spec.type) {
    case "equal":
      return [...spec.members];
    case "exact":
      return Object.entries(spec.amounts).filter(([, v]) => BigInt(v) > 0n).map(([k]) => k);
    case "percent":
      return Object.entries(spec.bps).filter(([, v]) => v > 0).map(([k]) => k);
    case "shares":
      return Object.entries(spec.shares).filter(([, v]) => v > 0).map(([k]) => k);
  }
}

export const sharesToStrings = (s: Shares): Record<string, string> =>
  Object.fromEntries(Object.entries(s).map(([k, v]) => [k, v.toString()]));

export const sharesFromStrings = (s: Record<string, string>): Shares =>
  Object.fromEntries(Object.entries(s).map(([k, v]) => [k, BigInt(v)]));
