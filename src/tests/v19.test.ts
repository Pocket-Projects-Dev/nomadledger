import { test } from "node:test";
import assert from "node:assert/strict";
import { settleLines, settlePlan, simplifyDebts, type Payment, type Transfer } from "../lib/ledger/simplify.ts";
import { summarise } from "../lib/ledger/summary.ts";
import { computeExpense } from "../lib/sync/compute.ts";
import { likelyDuplicates, sameRecentPayment, settlementForClaim, settlementIdForClaim } from "../lib/ledger/payments.ts";
import type { LocalClaim, LocalExpense, LocalMember, LocalSettlement, LocalTrip } from "../lib/local/types.ts";

const line = (t: Transfer) => `${t.from}>${t.to}:${t.amount}`;
const lines = (ts: Transfer[]) => ts.map(line).sort();
const pay = (b: Record<string, bigint>, p: Payment) => ({ ...b, [p.from]: (b[p.from] ?? 0n) + p.amount, [p.to]: (b[p.to] ?? 0n) - p.amount });
const actualOf = (basis: Record<string, bigint>, ps: Payment[]) => ps.reduce(pay, { ...basis });

test("v19: the old way reshuffled other people when one person paid exactly what it said", () => {
  // Found by search: paying B→A 200 exactly used to move Chitra from A to K and Gopi from K to A.
  const basis = { K: 4100n, D: -2000n, G: -400n, H: -1600n, A: 600n, B: -300n, C: -400n };
  const before = simplifyDebts(basis);
  assert.deepEqual(lines(before), ["B>A:200", "B>K:100", "C>A:400", "D>K:2000", "G>K:400", "H>K:1600"]);
  const p: Payment = { from: "B", to: "A", amount: 200n, at: "2026-12-18T10:00:00Z", id: "s1" };
  assert.deepEqual(lines(simplifyDebts(pay(basis, p))), ["B>K:100", "C>K:400", "D>K:2000", "G>A:400", "H>K:1600"], "the old reshuffle");
  // Now: only the paid line goes.
  assert.deepEqual(lines(settlePlan(basis, [p], pay(basis, p))), ["B>K:100", "C>A:400", "D>K:2000", "G>K:400", "H>K:1600"]);
});

test("v19: Divya pays you; Gopi's line doesn't move", () => {
  const basis = { K: 18000n, H: 3000n, D: -14000n, G: -3500n, X: -3500n };
  const plan = settlePlan(basis, [], basis);
  const gopi = plan.filter((t) => t.from === "G").map(line);
  const p: Payment = { from: "D", to: "K", amount: 14000n, at: "2026-12-18T09:00:00Z", id: "s1" };
  const after = settlePlan(basis, [p], pay(basis, p));
  assert.deepEqual(after.filter((t) => t.from === "G").map(line), gopi);
  assert.ok(!after.some((t) => t.from === "D"), "Divya is done");
});

test("v19: overpaying forwards the extra; paying the wrong person gets passed on", () => {
  // Plan: D→K 9000, D→H 5000. D pays K all 14000: K passes 5000 to H, D is done.
  const basis = { K: 9000n, H: 5000n, D: -14000n };
  assert.deepEqual(lines(settlePlan(basis, [], basis)), ["D>H:5000", "D>K:9000"]);
  const over: Payment = { from: "D", to: "K", amount: 14000n, at: "2026-12-18T09:00:00Z", id: "s1" };
  assert.deepEqual(lines(settlePlan(basis, [over], pay(basis, over))), ["K>H:5000"]);
  // Plan D→K 14000; D pays G by mistake: G passes it to K.
  const b2 = { K: 14000n, D: -14000n, G: 0n };
  const wrong: Payment = { from: "D", to: "G", amount: 14000n, at: "2026-12-18T09:00:00Z", id: "s1" };
  assert.deepEqual(lines(settlePlan(b2, [wrong], pay(b2, wrong))), ["G>K:14000"]);
  // Too much with nobody left to pay: the rest comes back.
  const b3 = { K: 500n, G: -500n };
  const tip: Payment = { from: "G", to: "K", amount: 800n, at: "2026-12-18T09:00:00Z", id: "s1" };
  assert.deepEqual(lines(settlePlan(b3, [tip], pay(b3, tip))), ["K>G:300"]);
  // You pay someone who owes you: they owe you that much more, nothing else moves.
  const b4 = { K: 500n, G: -500n, H: 100n, X: -100n };
  const back: Payment = { from: "K", to: "G", amount: 200n, at: "2026-12-18T09:00:00Z", id: "s1" };
  assert.deepEqual(lines(settlePlan(b4, [back], pay(b4, back))), ["G>K:700", "X>H:100"]);
});

// Small deterministic random generator, so failures reproduce.
function rng(seed: number) {
  let x = seed >>> 0;
  return (n: number) => { x = (x * 1664525 + 1013904223) >>> 0; return x % n; };
}

test("v19 property: lines always settle everyone exactly, and paying a line never moves another", () => {
  const people = ["K", "D", "G", "H", "A", "B", "C", "E", "F", "I", "J"];
  let checks = 0;
  for (let seed = 1; seed <= 1500; seed++) {
    const r = rng(seed);
    const v = people.map(() => BigInt((r(201) - 100) * 100 + r(100)));
    const sum = v.reduce((a, x) => a + x, 0n); v[0] -= sum;
    const basis: Record<string, bigint> = {}; people.forEach((id, i) => (basis[id] = v[i]));
    // A messy history: plan lines in full or part, overpayments, wrong people, people paying back.
    const history: Payment[] = [];
    for (let step = 0; step < 6; step++) {
      const now = settlePlan(basis, history, actualOf(basis, history));
      const kind = r(6);
      const at = `2026-12-18T${String(8 + step).padStart(2, "0")}:00:00Z`;
      if (now.length && kind < 3) {
        const l = now[r(now.length)];
        const amount = kind === 0 ? l.amount : kind === 1 ? l.amount / 2n + 1n : l.amount + BigInt(1 + r(5000));
        history.push({ from: l.from, to: l.to, amount, at, id: `s${step}` });
      } else {
        const from = people[r(people.length)]; let to = people[r(people.length)];
        if (to === from) to = people[(people.indexOf(from) + 1) % people.length];
        history.push({ from, to, amount: BigInt(1 + r(8000)), at, id: `s${step}` });
      }
    }
    const actual = actualOf(basis, history);
    const res = settleLines(basis, history, actual);
    assert.ok(res.ok, `seed ${seed}: lines must settle balances without the fallback`);
    const seen = new Set<string>();
    for (const t of res.lines) {
      assert.ok(t.from !== t.to && t.amount > 0n, `seed ${seed}: no empty or self lines`);
      const k = [t.from, t.to].sort().join("|");
      assert.ok(!seen.has(k), `seed ${seed}: one line per pair`); seen.add(k);
    }
    // Same answer whatever order the payments arrive in.
    const shuffled = [...history].sort(() => (r(2) ? 1 : -1));
    assert.deepEqual(lines(settlePlan(basis, shuffled, actual)), lines(res.lines), `seed ${seed}: deterministic`);
    // Pay any current line, in full or in part: only that line changes.
    if (!res.lines.length) continue;
    const l = res.lines[r(res.lines.length)];
    const part = r(2) ? l.amount : 1n + BigInt(r(Number(l.amount)));
    const p: Payment = { from: l.from, to: l.to, amount: part, at: "2026-12-19T00:00:00Z", id: "zz" };
    const after = settlePlan(basis, [...history, p], pay(actual, p));
    const expect = res.lines.map((t) => (t === l ? { ...t, amount: t.amount - part } : t)).filter((t) => t.amount > 0n);
    assert.deepEqual(lines(after), lines(expect), `seed ${seed}: paying ${line(l)} by ${part} moved other lines`);
    // Overpaying a line only touches lines of the payer and the receiver.
    const big: Payment = { ...p, amount: l.amount + 777n };
    const over = settlePlan(basis, [...history, big], pay(actual, big));
    const untouched = (ts: Transfer[]) => lines(ts.filter((t) => ![t.from, t.to].includes(l.from) && ![t.from, t.to].includes(l.to)));
    assert.deepEqual(untouched(over), untouched(res.lines), `seed ${seed}: overpaying ${line(l)} touched someone else`);
    checks++;
  }
  assert.ok(checks > 1000);
});

test("v19: no payments → the plan is exactly the old fewest-payments answer", () => {
  for (let seed = 1; seed <= 300; seed++) {
    const r = rng(seed);
    const ids = ["a", "b", "c", "d", "e", "f"];
    const v = ids.map(() => BigInt(r(20001) - 10000)); const s = v.reduce((a, x) => a + x, 0n); v[0] -= s;
    const b: Record<string, bigint> = {}; ids.forEach((id, i) => (b[id] = v[i]));
    assert.deepEqual(lines(settlePlan(b, [], b)), lines(simplifyDebts(b)));
  }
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
