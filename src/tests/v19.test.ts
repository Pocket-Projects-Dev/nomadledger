import { test } from "node:test";
import assert from "node:assert/strict";
import { simplifyDebts, steadyPlan, type Transfer } from "../lib/ledger/simplify.ts";
import { summarise } from "../lib/ledger/summary.ts";
import { computeExpense } from "../lib/sync/compute.ts";
import { likelyDuplicates, sameRecentPayment, settlementForClaim, settlementIdForClaim } from "../lib/ledger/payments.ts";
import type { LocalClaim, LocalExpense, LocalMember, LocalSettlement, LocalTrip } from "../lib/local/types.ts";

type Payment = { from: string; to: string; amount: bigint };
const line = (t: Transfer) => `${t.from}>${t.to}:${t.amount}`;
const lines = (ts: Transfer[]) => ts.map(line).sort();
const pay = (b: Record<string, bigint>, p: Payment) => ({ ...b, [p.from]: (b[p.from] ?? 0n) + p.amount, [p.to]: (b[p.to] ?? 0n) - p.amount });

test("v19/v20: the old greedy reshuffled other people when one person paid exactly what it said; the steady plan doesn't", () => {
  // Found by search: paying B→A 200 exactly used to move C from A to K and G from K to A.
  const basis = { K: 4100n, D: -2000n, G: -400n, H: -1600n, A: 600n, B: -300n, C: -400n };
  const before = simplifyDebts(basis);
  assert.deepEqual(lines(before), ["B>A:200", "B>K:100", "C>A:400", "D>K:2000", "G>K:400", "H>K:1600"]);
  const p: Payment = { from: "B", to: "A", amount: 200n };
  assert.deepEqual(lines(simplifyDebts(pay(basis, p))), ["B>K:100", "C>K:400", "D>K:2000", "G>A:400", "H>K:1600"], "the old reshuffle");
  const plan = steadyPlan(basis, basis);
  const l = plan.find((t) => t.from === "B" && t.to === "A") ?? plan.find((t) => t.from === "B")!;
  const after = steadyPlan(pay(basis, { from: l.from, to: l.to, amount: l.amount }), basis);
  assert.deepEqual(lines(after), lines(plan.filter((t) => t !== l)), "steady: only the paid line goes");
});

/* ---------- through summarise, the way every screen gets it ---------- */

const K = "a0000000-0000-7000-8000-00000000000a";
const D = "a0000000-0000-7000-8000-00000000000d";
const G = "a0000000-0000-7000-8000-00000000000f";
const H = "a0000000-0000-7000-8000-00000000000b";
const trip = (over: Partial<LocalTrip> = {}): LocalTrip => ({
  id: "t1", name: "Sri Lanka", emoji: "🌴", baseCurrency: "INR", startDate: "2026-12-12", endDate: "2026-12-18",
  simplifyDebts: true, shareToken: "tok", budget: null, version: 1, deleted: false, updatedAt: "", ...over,
});
const member = (id: string, name: string, isOwner = false): LocalMember => ({ id, tripId: "t1", displayName: name, upiId: null, isOwner, version: 1, deleted: false, updatedAt: "" });
let n = 0;
function expense(amount: string, payer: string, people: string[]): LocalExpense {
  const split = { type: "equal" as const, members: people };
  const c = computeExpense({ originalAmount: amount, originalCurrency: "INR", baseCurrency: "INR", fxRate: "1", payerMemberId: payer, split });
  n++;
  return {
    id: `e${n}`, tripId: "t1", title: `E${n}`, category: "food", localDate: "2026-12-14", originalAmount: amount, originalCurrency: "INR",
    fxRate: "1", fxRateDate: null, fxMethod: "same", fxRefRate: null, baseAmount: c.baseAmount, payerMemberId: payer, split, shares: c.shares,
    notes: null, version: 1, deleted: false, createdAt: "2026-12-14T00:00:00Z", updatedAt: "",
  };
}
const settlement = (id: string, from: string, to: string, amount: string, createdAt: string, deleted = false): LocalSettlement => ({
  id, tripId: "t1", fromMemberId: from, toMemberId: to, amount, method: "upi", note: null, localDate: createdAt.slice(0, 10),
  version: 1, deleted, createdAt, updatedAt: createdAt,
});

test("v19 summarise: balances unchanged; a payment only changes its own line; deleting it restores the plan", () => {
  const members = [member(K, "Kaarthik", true), member(D, "Divya"), member(G, "Gopi"), member(H, "Harish")];
  const rows = [expense("4000000", K, [K, D, G, H]), expense("1200000", H, [D, G, H]), expense("90000", G, [K, G])];
  const s0 = summarise(trip(), members, rows, []);
  const toPay = s0.transfers.find((t) => t.from === D)!;
  const paid = settlement("s1", D, toPay.to, toPay.amount.toString(), "2026-12-18T09:00:00Z");
  const s1 = summarise(trip(), members, rows, [paid]);
  assert.deepEqual(lines(s1.transfers), lines(s0.transfers.filter((t) => t !== toPay)));
  assert.equal(s1.balances[G], s0.balances[G], "Gopi's own balance never moves when Divya pays");
  assert.equal(s1.balances[D], s0.balances[D] + toPay.amount);
  const s2 = summarise(trip(), members, rows, [{ ...paid, deleted: true }]);
  assert.deepEqual(lines(s2.transfers), lines(s0.transfers));
  // "Fewest payments" off still shows who owes whom directly.
  assert.ok(summarise(trip({ simplifyDebts: false }), members, rows, [paid]).transfers.length >= s1.transfers.length);
});

/* ---------- payments recorded twice ---------- */


test("v19: a confirmed claim always becomes the same payment record", () => {
  const claim: LocalClaim = {
    id: "0b4c9a8e-6d0f-4a51-9c1e-6f2b7d3e8a10", tripId: "t1", fromMemberId: D, toMemberId: K, amount: "1400000", method: "upi", note: null,
    status: "pending", settlementId: null, version: 1, createdAt: "2026-12-18T09:00:00Z", updatedAt: "2026-12-18T09:00:00Z",
  };
  const a = settlementForClaim(claim, undefined, "2026-12-18T09:05:00.000Z", "2026-12-18");
  const b = settlementForClaim(claim, undefined, "2026-12-18T09:05:00.050Z", "2026-12-18");
  assert.equal(a.id, b.id, "double tap or a second phone: same id, so one record");
  assert.equal(a.id, settlementIdForClaim(claim.id));
  assert.notEqual(a.id, claim.id);
  assert.match(a.id, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.deepEqual([a.fromMemberId, a.toMemberId, a.amount, a.version, a.deleted], [D, K, "1400000", 0, false]);
  // Undo removed it; confirming again brings the same record back (synced version kept).
  const back = settlementForClaim(claim, { ...a, version: 2, deleted: true }, "2026-12-18T10:00:00.000Z", "2026-12-19");
  assert.deepEqual([back.id, back.version, back.deleted, back.createdAt, back.localDate], [a.id, 2, false, a.createdAt, "2026-12-18"]);
  assert.notEqual(settlementIdForClaim("0b4c9a8e-6d0f-4a51-9c1e-6f2b7d3e8a11"), a.id);
});

test("v19: payments that look recorded twice are flagged, real repeats a day apart aren't", () => {
  const s = [
    settlement("s1", D, K, "1400000", "2026-12-18T09:00:00Z"),
    settlement("s2", D, K, "1400000", "2026-12-18T09:01:30Z"), // double tap / organiser too
    settlement("s3", G, K, "50000", "2026-12-18T09:02:00Z"),
    settlement("s4", G, K, "50000", "2026-12-20T09:02:00Z"), // two days later: a real second payment
    settlement("s5", D, H, "1400000", "2026-12-18T09:03:00Z"), // different person
    settlement("s6", D, K, "1400000", "2026-12-18T09:04:00Z", true), // removed already
  ];
  const d = likelyDuplicates(s);
  assert.deepEqual([...d.keys()], ["s2"]);
  assert.equal(d.get("s2")!.id, "s1");
  const now = Date.parse("2026-12-18T12:00:00Z");
  assert.equal(sameRecentPayment(s, D, K, 1400000n, now)?.id, "s2");
  assert.equal(sameRecentPayment(s, D, K, 1300000n, now), undefined);
  assert.equal(sameRecentPayment(s, D, K, 1400000n, Date.parse("2026-12-20T12:00:00Z")), undefined, "older than a day");
});
