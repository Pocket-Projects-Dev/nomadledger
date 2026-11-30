import { test } from "node:test";
import assert from "node:assert/strict";
import { backupSummary, buildBackup, parseBackup } from "../lib/local/backup.ts";
import { validateClaim } from "../lib/share/claims.ts";
import { applyOps, type ApplyDeps } from "../lib/sync/apply.ts";

const T = "018f0000-0000-7000-8000-000000000001";
const A = "018f0000-0000-7000-8000-0000000000a1";
const B = "018f0000-0000-7000-8000-0000000000a2";

const sample = () => buildBackup({
  exportedAt: "2026-12-01T10:00:00.000Z", account: "k@example.com", profile: { displayName: "K", upiId: null, homeCurrency: "INR" },
  trips: [{ id: T, name: "Goa", emoji: "🏖️", baseCurrency: "INR", startDate: null, endDate: null, simplifyDebts: true, shareToken: null, budget: null, version: 3, deleted: false, updatedAt: "" }],
  members: [{ id: A, tripId: T, displayName: "Me", upiId: null, isOwner: true, version: 1, deleted: false, updatedAt: "" }],
  expenses: [{ id: "e1", tripId: T, title: "Dinner", category: "food", localDate: "2026-12-01", originalAmount: "1000", originalCurrency: "INR", fxRate: "1", fxRateDate: null, fxMethod: "same", fxRefRate: null, baseAmount: "1000", payerMemberId: A, split: { type: "equal", members: [A] }, shares: { [A]: "1000" }, notes: null, version: 2, deleted: false, createdAt: "", updatedAt: "" }],
  settlements: [],
});

test("a backup survives the round trip through a file", () => {
  const r = parseBackup(JSON.stringify(sample()));
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.backup.expenses[0].baseAmount, "1000");
    assert.match(backupSummary(r.backup), /^1 trip\(s\), 1 expense\(s\) and 0 payment\(s\)/);
  }
});

test("damaged or foreign files are refused whole, with a plain reason", () => {
  assert.match((parseBackup("not json") as { error: string }).error, /isn't a NomadLedger backup/);
  assert.match((parseBackup('{"app":"other"}') as { error: string }).error, /isn't a NomadLedger backup/);
  assert.match((parseBackup(JSON.stringify({ ...sample(), format: 2 })) as { error: string }).error, /newer version/);
  const broken = sample(); broken.expenses[0].baseAmount = "12.5";
  assert.match((parseBackup(JSON.stringify(broken)) as { error: string }).error, /damaged/);
  const orphan = sample(); orphan.members[0].tripId = "somewhere-else";
  assert.match((parseBackup(JSON.stringify(orphan)) as { error: string }).error, /incomplete/);
});

test("an \"I've paid\" claim must match a real debt and not exceed it", () => {
  const base = { currency: "INR", memberIds: new Set([A, B]), transfers: [{ from: B, to: A, amount: 50000n }] };
  assert.deepEqual(validateClaim({ ...base, fromId: B, toId: A, amount: "500" }), { ok: true, amount: 50000n });
  assert.deepEqual(validateClaim({ ...base, fromId: B, toId: A, amount: "200.50" }), { ok: true, amount: 20050n });
  assert.equal(validateClaim({ ...base, fromId: B, toId: A, amount: "501" }).ok, false);
  assert.equal(validateClaim({ ...base, fromId: A, toId: B, amount: "10" }).ok, false, "nothing owed in that direction");
  assert.equal(validateClaim({ ...base, fromId: B, toId: B, amount: "10" }).ok, false);
  assert.equal(validateClaim({ ...base, fromId: "x", toId: A, amount: "10" }).ok, false);
  assert.equal(validateClaim({ ...base, fromId: B, toId: A, amount: "abc" }).ok, false);
});

test("deciding a claim syncs as its own change with no ledger lines", async () => {
  const sent: Array<{ entity: unknown; entries: unknown[] }> = [];
  const deps: ApplyDeps = {
    loadTrip: async () => ({ trip: { baseCurrency: "INR", memberIds: new Set([A, B]) }, error: null }),
    applyOp: async (op, entries) => { sent.push({ entity: op.entity, entries }); return { data: { status: "applied", version: 2 }, error: null }; },
  };
  const res = await applyOps([{
    opId: "018f0000-0000-7000-8000-000000000c01", entity: "claim", entityId: "018f0000-0000-7000-8000-000000000c02",
    baseVersion: 1, deleted: false, clientTs: "x", data: { tripId: T, status: "accepted", settlementId: "018f0000-0000-7000-8000-000000000c03" },
  }], deps);
  assert.equal(res.results[0].status, "applied");
  assert.deepEqual(sent, [{ entity: "claim", entries: [] }]);
});
