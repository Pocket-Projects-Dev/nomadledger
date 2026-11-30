import { test } from "node:test";
import assert from "node:assert/strict";
import { applyOps, type ApplyDeps, type TripInfo } from "../lib/sync/apply.ts";
import { classifyDbError } from "../lib/sync/classify.ts";

const T = "018f0000-0000-7000-8000-000000000001";
const ME = "018f0000-0000-7000-8000-0000000000a1";
const BALA = "018f0000-0000-7000-8000-0000000000a2";
const uid = (n: number) => `018f0000-0000-7000-8000-${String(n).padStart(12, "0")}`;

const tripOp = (n = 1) => ({
  opId: uid(100 + n), entity: "trip", entityId: T, baseVersion: 0, deleted: false, clientTs: "x",
  data: { name: "Goa", emoji: "🏖️", baseCurrency: "INR", startDate: null, endDate: null, simplifyDebts: true, shareToken: null, budget: null },
});
const memberOp = (id: string, name: string, n: number) => ({
  opId: uid(200 + n), entity: "member", entityId: id, baseVersion: 0, deleted: false, clientTs: "x",
  data: { tripId: T, displayName: name, upiId: null, isOwner: id === ME },
});
const expenseOp = (n: number, extra: Record<string, unknown> = {}) => ({
  opId: uid(300 + n), entity: "expense", entityId: uid(400 + n), baseVersion: 0, deleted: false, clientTs: "x",
  data: {
    tripId: T, title: "Dinner", category: "food", localDate: "2026-12-01", originalAmount: "100000", originalCurrency: "INR",
    fxRate: "1", fxRateDate: null, fxMethod: "same", fxRefRate: null, payerMemberId: ME,
    split: { type: "equal", members: [ME, BALA] }, notes: null, baseAmount: "1", shares: {}, ...extra,
  },
});

/** A tiny in-memory stand-in for the database. */
function fakeDb(opts: { failOn?: string; error?: { code?: string; message?: string }; tripError?: { code?: string; message?: string } } = {}) {
  const trips = new Map<string, TripInfo>();
  const applied: Array<Record<string, unknown>> = [];
  const deps: ApplyDeps = {
    async loadTrip(id) {
      if (opts.tripError) return { trip: null, error: opts.tripError };
      const t = trips.get(id);
      return { trip: t ? { baseCurrency: t.baseCurrency, memberIds: new Set(t.memberIds) } : null, error: null };
    },
    async applyOp(op, entries) {
      if (opts.failOn && op.entityId === opts.failOn) return { data: null, error: opts.error ?? null };
      const d = op.data as Record<string, string>;
      if (op.entity === "trip") trips.set(String(op.entityId), { baseCurrency: d.baseCurrency, memberIds: new Set() });
      if (op.entity === "member") trips.get(d.tripId)?.memberIds.add(String(op.entityId));
      applied.push({ ...op, entries });
      return { data: { status: "applied", version: 1, row: { id: op.entityId } }, error: null };
    },
  };
  return { deps, applied, trips };
}

test("trip, people and an expense in one batch all apply, in order", async () => {
  const db = fakeDb();
  const res = await applyOps([tripOp(), memberOp(ME, "Me", 1), memberOp(BALA, "Bala", 2), expenseOp(1)], db.deps);
  assert.deepEqual(res.results.map((r) => r.status), ["applied", "applied", "applied", "applied"]);
  assert.equal(res.halted, undefined);
  const exp = db.applied[3] as { data: Record<string, unknown>; entries: Array<{ amount: string }> };
  assert.equal(exp.data.baseAmount, "100000", "server recomputes the total");
  assert.deepEqual(exp.data.shares, { [ME]: "50000", [BALA]: "50000" });
  assert.equal(exp.entries.reduce((s, e) => s + BigInt(e.amount), 0n), 0n, "ledger lines sum to zero");
});

test("an expense whose trip hasn't synced waits instead of being refused", async () => {
  const db = fakeDb();
  const res = await applyOps([expenseOp(1)], db.deps);
  assert.equal(res.results[0].status, "retry");
  assert.match(res.results[0].error ?? "", /trip/i);
});

test("an expense naming someone not yet on the server waits; the rest of the batch carries on", async () => {
  const db = fakeDb();
  const res = await applyOps([tripOp(), memberOp(ME, "Me", 1), expenseOp(1), memberOp(uid(900), "Later", 3)], db.deps);
  assert.deepEqual(res.results.map((r) => r.status), ["applied", "applied", "retry", "applied"]);
});

test("a missing migration halts the batch but keeps what already applied", async () => {
  const db = fakeDb({ failOn: BALA, error: { code: "PGRST202", message: "Could not find the function public.nl_apply_op in the schema cache" } });
  const res = await applyOps([tripOp(), memberOp(ME, "Me", 1), memberOp(BALA, "Bala", 2), expenseOp(1)], db.deps);
  assert.deepEqual(res.results.map((r) => r.status), ["applied", "applied"]);
  assert.equal(res.halted?.kind, "setup");
});

test("a database that can't be reached halts instead of refusing changes", async () => {
  const db = fakeDb({ tripError: { message: "TypeError: fetch failed" } });
  const res = await applyOps([expenseOp(1)], db.deps);
  assert.equal(res.results.length, 0);
  assert.equal(res.halted?.kind, "unavailable");
});

test("a foreign-key miss is retried, a broken total is refused", async () => {
  const fk = fakeDb({ failOn: uid(401), error: { code: "23503", message: "violates foreign key constraint" } });
  await applyOps([tripOp(), memberOp(ME, "Me", 1), memberOp(BALA, "Bala", 2)], fk.deps);
  assert.equal((await applyOps([expenseOp(1)], fk.deps)).results[0].status, "retry");

  const bad = fakeDb({ failOn: uid(401), error: { code: "23514", message: "does not sum to zero" } });
  await applyOps([tripOp(), memberOp(ME, "Me", 1), memberOp(BALA, "Bala", 2)], bad.deps);
  const r = (await applyOps([expenseOp(1)], bad.deps)).results[0];
  assert.equal(r.status, "rejected");
});

test("a malformed change is refused on its own without sinking the batch", async () => {
  const db = fakeDb();
  const broken = { ...tripOp(2), data: { name: "" } };
  const res = await applyOps([broken, { nonsense: true }, tripOp()], db.deps);
  assert.deepEqual(res.results.map((r) => r.status), ["rejected", "applied"]);
});

test("same-currency expenses never carry a conversion", async () => {
  const db = fakeDb();
  await applyOps([tripOp(), memberOp(ME, "Me", 1), memberOp(BALA, "Bala", 2)], db.deps);
  await applyOps([expenseOp(1, { fxRate: "2", fxMethod: "manual", fxRefRate: "1.9" })], db.deps);
  const sent = db.applied.at(-1) as { data: Record<string, unknown> };
  assert.equal(sent.data.fxRate, "1");
  assert.equal(sent.data.fxRefRate, null);
  assert.equal(sent.data.baseAmount, "100000");
});

test("a payment to yourself is refused; one to someone not synced yet waits", async () => {
  const db = fakeDb();
  await applyOps([tripOp(), memberOp(ME, "Me", 1)], db.deps);
  const pay = (to: string) => ({
    opId: uid(500), entity: "settlement", entityId: uid(600), baseVersion: 0, deleted: false, clientTs: "x",
    data: { tripId: T, fromMemberId: ME, toMemberId: to, amount: "100", method: "cash", note: null, localDate: "2026-12-01" },
  });
  assert.equal((await applyOps([pay(ME)], db.deps)).results[0].status, "rejected");
  assert.equal((await applyOps([pay(BALA)], db.deps)).results[0].status, "retry");
});

test("classifier: setup, outage, busy and refusal cases", () => {
  assert.equal(classifyDbError({ code: "42883", message: "function does not exist" }).kind, "halt");
  assert.equal(classifyDbError({ code: "PGRST001", message: "Could not connect" }).kind, "halt");
  assert.equal(classifyDbError({ message: "fetch failed" }).kind, "halt");
  assert.equal(classifyDbError({ code: "40P01", message: "deadlock" }).kind, "retry");
  assert.equal(classifyDbError({ code: "23505", message: "duplicate key" }).kind, "reject");
  assert.equal(classifyDbError({ code: "42501", message: "new row violates row-level security" }).kind, "reject");
});
