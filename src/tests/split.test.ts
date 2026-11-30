import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { allocate, computeShares, validateSplit, type SplitSpec } from "../lib/ledger/split.ts";

const A = "a0000000-0000-7000-8000-000000000001";
const B = "a0000000-0000-7000-8000-000000000002";
const C = "a0000000-0000-7000-8000-000000000003";

test("equal split gives the leftover paisa to the smallest id", () => {
  const s = allocate(100000n, [{ id: C, weight: 1n }, { id: A, weight: 1n }, { id: B, weight: 1n }]);
  assert.deepEqual(s, { [A]: 33334n, [B]: 33333n, [C]: 33333n });
});

test("largest remainder beats id order", () => {
  // 10 split 1:2 → 3.33 / 6.67 → B has the larger remainder
  const s = allocate(10n, [{ id: A, weight: 1n }, { id: B, weight: 2n }]);
  assert.deepEqual(s, { [A]: 3n, [B]: 7n });
});

test("zero weights are excluded, zero totals allowed", () => {
  assert.deepEqual(allocate(0n, [{ id: A, weight: 1n }]), { [A]: 0n });
  assert.deepEqual(allocate(5n, [{ id: A, weight: 0n }, { id: B, weight: 3n }]), { [B]: 5n });
  assert.throws(() => allocate(5n, [{ id: A, weight: 0n }]));
});

test("validateSplit explains what's wrong", () => {
  assert.equal(validateSplit({ type: "exact", amounts: { [A]: "50", [B]: "40" } }, 100n), "Some of the amount is still unassigned");
  assert.equal(validateSplit({ type: "exact", amounts: { [A]: "60", [B]: "60" } }, 100n), "Assigned more than the total");
  assert.equal(validateSplit({ type: "percent", bps: { [A]: 5000, [B]: 4000 } }, 100n), "Percentages must add up to 100%");
  assert.equal(validateSplit({ type: "equal", members: [] }, 100n), "Pick at least one person");
  assert.equal(validateSplit({ type: "shares", shares: { [A]: 2, [B]: 1 } }, 100n), null);
});

test("exact split in a foreign currency scales into the base amount", () => {
  // Original 30.00 USD split 10/20, base 2497.50 INR → 832.50 / 1665.00
  const spec: SplitSpec = { type: "exact", amounts: { [A]: "1000", [B]: "2000" } };
  assert.deepEqual(computeShares(249750n, spec, 3000n), { [A]: 83250n, [B]: 166500n });
});

test("property: shares always sum to the total, never negative, deterministic", () => {
  const ids = fc.uniqueArray(fc.uuid(), { minLength: 1, maxLength: 50 });
  fc.assert(
    fc.property(fc.bigInt({ min: 0n, max: 10n ** 14n }), ids, fc.array(fc.integer({ min: 1, max: 1000 }), { minLength: 50, maxLength: 50 }), (total, members, ws) => {
      const weights = members.map((id, i) => ({ id, weight: BigInt(ws[i]) }));
      const s1 = allocate(total, weights);
      const s2 = allocate(total, [...weights].reverse());
      const sum = Object.values(s1).reduce((a, b) => a + b, 0n);
      assert.equal(sum, total);
      assert.ok(Object.values(s1).every((v) => v >= 0n));
      assert.deepEqual(s1, s2); // input order never matters
    }),
    { numRuns: 500 },
  );
});

test("property: each share is within 1 minor unit of its exact value", () => {
  fc.assert(
    fc.property(fc.bigInt({ min: 0n, max: 10n ** 12n }), fc.integer({ min: 1, max: 30 }), (total, n) => {
      const weights = Array.from({ length: n }, (_, i) => ({ id: `m${String(i).padStart(3, "0")}`, weight: 1n }));
      const s = allocate(total, weights);
      const lo = total / BigInt(n);
      for (const v of Object.values(s)) assert.ok(v === lo || v === lo + 1n);
    }),
    { numRuns: 300 },
  );
});
