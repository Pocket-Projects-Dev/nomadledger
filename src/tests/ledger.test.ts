import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { computeBalances, directDebts, expenseEntries, type LedgerExpense, type LedgerSettlement } from "../lib/ledger/balances.ts";
import { simplifyDebts } from "../lib/ledger/simplify.ts";
import { allocate } from "../lib/ledger/split.ts";
import { computeExpense } from "../lib/sync/compute.ts";

const ids = ["m1", "m2", "m3", "m4", "m5"];

test("worked example from the design doc", () => {
  const shares = allocate(100000n, ids.slice(0, 3).map((id) => ({ id, weight: 1n })));
  const bal = computeBalances(ids.slice(0, 3), [{ payerId: "m1", baseAmount: 100000n, shares }], []);
  assert.deepEqual(bal, { m1: 66666n, m2: -33333n, m3: -33333n });
});

test("expense entries always sum to zero", () => {
  const e = computeExpense({
    originalAmount: "3000", originalCurrency: "USD", baseCurrency: "INR", fxRate: "83.25",
    payerMemberId: "m1", split: { type: "shares", shares: { m1: 2, m2: 1 } },
  });
  assert.equal(e.baseAmount, "249750");
  assert.equal(e.entries.reduce((s, x) => s + x.amount, 0n), 0n);
  assert.deepEqual(e.shares, { m1: "166500", m2: "83250" });
});

test("settlements move balances toward zero", () => {
  const exp: LedgerExpense[] = [{ payerId: "m1", baseAmount: 1000n, shares: { m1: 500n, m2: 500n } }];
  const pay: LedgerSettlement[] = [{ fromId: "m2", toId: "m1", amount: 500n }];
  assert.deepEqual(computeBalances(["m1", "m2"], exp, pay), { m1: 0n, m2: 0n });
});

test("deleted records are ignored", () => {
  const exp: LedgerExpense[] = [{ payerId: "m1", baseAmount: 1000n, shares: { m1: 500n, m2: 500n }, deleted: true }];
  assert.deepEqual(computeBalances(["m1", "m2"], exp, []), { m1: 0n, m2: 0n });
});

test("simplify: hand-checked cases", () => {
  assert.deepEqual(simplifyDebts({}), []);
  assert.deepEqual(simplifyDebts({ a: 0n, b: 0n }), []);
  assert.deepEqual(simplifyDebts({ a: 100n, b: -100n }), [{ from: "b", to: "a", amount: 100n }]);
  // One person paid everything
  assert.deepEqual(simplifyDebts({ a: 300n, b: -100n, c: -100n, d: -100n }), [
    { from: "b", to: "a", amount: 100n },
    { from: "c", to: "a", amount: 100n },
    { from: "d", to: "a", amount: 100n },
  ]);
  // Chain a→b→c collapses to one transfer
  assert.deepEqual(simplifyDebts({ a: -50n, b: 0n, c: 50n }), [{ from: "a", to: "c", amount: 50n }]);
});

test("direct debts net each pair", () => {
  const exp: LedgerExpense[] = [
    { payerId: "m1", baseAmount: 100n, shares: { m1: 50n, m2: 50n } },
    { payerId: "m2", baseAmount: 60n, shares: { m1: 30n, m2: 30n } },
  ];
  assert.deepEqual(directDebts(exp, []), [{ from: "m2", to: "m1", amount: 20n }]);
  assert.deepEqual(directDebts(exp, [{ fromId: "m2", toId: "m1", amount: 20n }]), []);
});

const balancesArb = fc
  .array(fc.bigInt({ min: -(10n ** 9n), max: 10n ** 9n }), { minLength: 1, maxLength: 30 })
  .map((vals) => {
    const sum = vals.reduce((s, v) => s + v, 0n);
    const out: Record<string, bigint> = {};
    vals.forEach((v, i) => (out[`p${String(i).padStart(2, "0")}`] = v));
    out["zz-balance"] = -sum;
    return out;
  });

test("property: simplification preserves every net balance and is deterministic", () => {
  fc.assert(
    fc.property(balancesArb, (bal) => {
      const transfers = simplifyDebts(bal);
      const net: Record<string, bigint> = Object.fromEntries(Object.keys(bal).map((k) => [k, 0n]));
      for (const t of transfers) {
        assert.ok(t.amount > 0n);
        net[t.from] -= t.amount;
        net[t.to] += t.amount;
      }
      for (const k of Object.keys(bal)) assert.equal(net[k], bal[k]);
      const nonZero = Object.values(bal).filter((v) => v !== 0n).length;
      assert.ok(transfers.length <= Math.max(0, nonZero - 1));
      const shuffled = Object.fromEntries(Object.entries(bal).reverse());
      assert.deepEqual(simplifyDebts(shuffled), transfers);
    }),
    { numRuns: 500 },
  );
});

test("property: random trips always balance to zero", () => {
  const expenseArb = fc.record({
    payer: fc.constantFrom(...ids),
    amount: fc.bigInt({ min: 0n, max: 10n ** 10n }),
    members: fc.subarray(ids, { minLength: 1 }),
  });
  fc.assert(
    fc.property(fc.array(expenseArb, { maxLength: 40 }), (raw) => {
      const exps: LedgerExpense[] = raw.map((r) => ({
        payerId: r.payer,
        baseAmount: r.amount,
        shares: allocate(r.amount, r.members.map((id) => ({ id, weight: 1n }))),
      }));
      for (const e of exps) assert.equal(expenseEntries(e).reduce((s, x) => s + x.amount, 0n), 0n);
      const bal = computeBalances(ids, exps, []);
      assert.equal(Object.values(bal).reduce((s, v) => s + v, 0n), 0n);
    }),
    { numRuns: 300 },
  );
});
