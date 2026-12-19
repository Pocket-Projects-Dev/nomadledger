import { test } from "node:test";
import assert from "node:assert/strict";
import { simplifyDebts, steadyPlan, type Transfer } from "../lib/ledger/simplify.ts";
import { couplesFromRows, partnersOf } from "../lib/couples.ts";

const line = (t: Transfer) => `${t.from}>${t.to}:${t.amount}`;
const lines = (ts: Transfer[]) => ts.map(line).sort();
const pay = (b: Record<string, bigint>, from: string, to: string, amount: bigint) => ({ ...b, [from]: b[from] + amount, [to]: b[to] - amount });

/** Every line runs from someone who owes to someone who's owed, and the lines settle everyone exactly. */
function assertClean(plan: Transfer[], actual: Record<string, bigint>, msg: string) {
  const net = new Map<string, bigint>();
  const seen = new Set<string>();
  for (const t of plan) {
    assert.ok(t.amount > 0n && t.from !== t.to, `${msg}: empty or self line`);
    assert.ok(actual[t.from] < 0n, `${msg}: ${t.from} pays but isn't owing (${actual[t.from]})`);
    assert.ok(actual[t.to] > 0n, `${msg}: ${t.to} receives but isn't owed (${actual[t.to]})`);
    const k = `${t.from}>${t.to}`;
    assert.ok(!seen.has(k), `${msg}: one line per pair`); seen.add(k);
    net.set(t.from, (net.get(t.from) ?? 0n) - t.amount);
    net.set(t.to, (net.get(t.to) ?? 0n) + t.amount);
  }
  for (const id of Object.keys(actual)) assert.equal(net.get(id) ?? 0n, actual[id], `${msg}: ${id} doesn't end at zero`);
}

// His trip on 19 Dec after Divya's ₹14,365.70 to him and Gobi's ₹41,000 to Harish (as Deepthi's full share + ₹13,280.45).
// Ids sort in the trip's member order.
const [K, H, Ma, Sh, Ni, Ar, Hs, HV, De, Go, Di] = ["00K", "03H", "04Ma", "05Sh", "06Ni", "07Ar", "08Hs", "09HV", "10De", "11Go", "12Di"];
const basis: Record<string, bigint> = { [K]: 7917443n, [H]: 13115466n, [Ma]: -2550131n, [Sh]: -2061792n, [Ni]: -2667495n, [Ar]: -2175973n, [Hs]: -2836566n, [HV]: -2333205n, [De]: -2771955n, [Go]: -1914241n, [Di]: -1721551n };
const actual = pay(pay(pay(basis, Di, K, 1436570n), De, H, 2771955n), Go, H, 1328045n);
const partners = partnersOf([{ id: "c1", members: [K, HV] }, { id: "c2", members: [De, Go] }, { id: "c3", members: [Sh, Ar] }]);

test("v20: his trip — Kaarthik only receives, Hari Varshinii pays him, nobody owed pays anyone", () => {
  const plan = steadyPlan(actual, basis, partners);
  assertClean(plan, actual, "his trip");
  assert.ok(!plan.some((t) => t.from === K), "Kaarthik is owed money, so he pays nobody");
  assert.ok(!plan.some((t) => t.from === H), "Harish is owed money, so he pays nobody");
  assert.equal(plan.find((t) => t.from === HV)?.to, K, "partners first: Hari Varshinii pays Kaarthik");
  assert.deepEqual(lines(plan), lines([
    { from: Sh, to: K, amount: 2061792n }, { from: Ni, to: K, amount: 2085876n }, { from: HV, to: K, amount: 2333205n },
    { from: Ma, to: H, amount: 2550131n }, { from: Ni, to: H, amount: 581619n }, { from: Ar, to: H, amount: 2175973n },
    { from: Hs, to: H, amount: 2836566n }, { from: Go, to: H, amount: 586196n }, { from: Di, to: H, amount: 284981n },
  ]));
  // Listed by who receives, in member order: everyone paying Kaarthik first.
  assert.deepEqual(plan.map((t) => t.to), [K, K, K, H, H, H, H, H, H]);
});

test("v20: his trip — each payment only removes its own line, all the way to settled", () => {
  let bal = { ...actual };
  let plan = steadyPlan(bal, basis, partners);
  while (plan.length) {
    const l = plan[0];
    bal = pay(bal, l.from, l.to, l.amount);
    const next = steadyPlan(bal, basis, partners);
    assert.deepEqual(lines(next), lines(plan.slice(1)), `paying ${line(l)} moved someone else`);
    plan = next;
  }
  assert.ok(Object.values(bal).every((v) => v === 0n));
});

function rng(seed: number) {
  let x = seed >>> 0;
  return (n: number) => { x = (x * 1664525 + 1013904223) >>> 0; return x % n; };
}

test("v20 property: clean, exact, deterministic, partners first, and paying any line never moves another", () => {
  const people = ["a", "b", "c", "d", "e", "f", "g", "h", "i", "j", "k"];
  let checks = 0;
  for (let seed = 1; seed <= 2000; seed++) {
    const r = rng(seed);
    const v = people.map(() => BigInt((r(201) - 100) * 100 + r(100)));
    const sum = v.reduce((a, x) => a + x, 0n); v[0] -= sum;
    const b: Record<string, bigint> = {}; people.forEach((id, i) => (b[id] = v[i]));
    // Random couples.
    const shuffled = [...people].sort(() => (r(2) ? 1 : -1));
    const cps = [0, 2, 4].filter(() => r(2)).map((i, n) => ({ id: `c${n}`, members: [shuffled[i], shuffled[i + 1]] }));
    const prt = partnersOf(cps);
    // A messy history on top of the expenses-only balances: plan lines in full or part, people paying the wrong person, overpaying.
    let act = { ...b };
    for (let step = 0; step < 5; step++) {
      const plan = steadyPlan(act, b, prt);
      if (plan.length && r(3) > 0) {
        const l = plan[r(plan.length)];
        const amt = r(4) === 0 ? l.amount + BigInt(1 + r(3000)) : r(2) ? l.amount : l.amount / 2n + 1n;
        act = pay(act, l.from, l.to, amt);
      } else {
        const from = people[r(people.length)]; let to = people[r(people.length)];
        if (to === from) to = people[(people.indexOf(from) + 1) % people.length];
        act = pay(act, from, to, BigInt(1 + r(5000)));
      }
    }
    const plan = steadyPlan(act, b, prt);
    assertClean(plan, act, `seed ${seed}`);
    assert.deepEqual(steadyPlan({ ...act }, { ...b }, { ...prt }), plan, `seed ${seed}: deterministic`);
    // Partners first: someone who owes pays their partner (if owed) as much as either allows.
    for (const [x, y] of Object.entries(prt)) {
      if (act[x] < 0n && act[y] > 0n) {
        const want = -act[x] < act[y] ? -act[x] : act[y];
        assert.equal(plan.find((t) => t.from === x && t.to === y)?.amount, want, `seed ${seed}: ${x} should pay partner ${y} first`);
      }
    }
    if (!plan.length) continue;
    // Pay any current line, in full or in part: only that line changes.
    const l = plan[r(plan.length)];
    const part = r(2) ? l.amount : 1n + BigInt(r(Number(l.amount)));
    const after = steadyPlan(pay(act, l.from, l.to, part), b, prt);
    const expect = plan.map((t) => (t === l ? { ...t, amount: t.amount - part } : t)).filter((t) => t.amount > 0n);
    assert.deepEqual(lines(after), lines(expect), `seed ${seed}: paying ${line(l)} by ${part} moved other lines`);
    checks++;
  }
  assert.ok(checks > 1500, `${checks}`);
});

test("v20: no payments and no couples → same number of payments as before, give or take", () => {
  let more = 0;
  for (let seed = 1; seed <= 500; seed++) {
    const r = rng(seed);
    const ids = ["a", "b", "c", "d", "e", "f", "g", "h"];
    const v = ids.map(() => BigInt(r(20001) - 10000)); const s = v.reduce((a, x) => a + x, 0n); v[0] -= s;
    const b: Record<string, bigint> = {}; ids.forEach((id, i) => (b[id] = v[i]));
    const steady = steadyPlan(b, b);
    assertClean(steady, b, `seed ${seed}`);
    const debtors = ids.filter((id) => b[id] < 0n).length, creditors = ids.filter((id) => b[id] > 0n).length;
    assert.ok(steady.length <= debtors + creditors - 1 + creditors, `seed ${seed}: too many payments`);
    if (steady.length > simplifyDebts(b).length) more++;
  }
  assert.ok(more < 150, `steady plan needed more payments than greedy in ${more} of 500`);
});

test("v20: couples from the server's rows", () => {
  const c = couplesFromRows([{ couple_id: "x", member_id: "m2" }, { couple_id: "x", member_id: "m1" }, { couple_id: "y", member_id: "m3" }]);
  assert.deepEqual(partnersOf(c), { m1: "m2", m2: "m1" }, "a couple needs two people");
});
