import { test } from "node:test";
import assert from "node:assert/strict";
import { afterApplied, backoffDelay, coalesce, type OutboxRecord } from "../lib/sync/outbox.ts";

const incoming = (opId: string, baseVersion = 0, data: unknown = { v: 1 }) => ({
  opId, entity: "expense" as const, entityId: "e1", tripId: "t1", baseVersion, deleted: false, data,
});

test("first change creates a pending record", () => {
  const r = coalesce(undefined, incoming("op1"), "2026-01-01T00:00:00.000Z");
  assert.equal(r.entityKey, "expense:e1");
  assert.equal(r.status, "pending");
  assert.equal(r.createdAt, "2026-01-01T00:00:00.000Z");
});

test("edits before sync replace the payload, keep base version and creation order", () => {
  const first = coalesce(undefined, incoming("op1", 3), "t1");
  const second = coalesce(first, incoming("op2", 999, { v: 2 }), "t2");
  assert.equal(second.opId, "op2");
  assert.equal(second.baseVersion, 3);
  assert.equal(second.createdAt, "t1");
  assert.deepEqual(second.data, { v: 2 });
});

test("a conflict stays a conflict until resolved", () => {
  const c: OutboxRecord = { ...coalesce(undefined, incoming("op1"), "t1"), status: "conflict" };
  assert.equal(coalesce(c, incoming("op2"), "t2").status, "conflict");
});

test("a rejected change becomes pending again when edited", () => {
  const r: OutboxRecord = { ...coalesce(undefined, incoming("op1"), "t1"), status: "rejected", lastError: "x" };
  const next = coalesce(r, incoming("op2"), "t2");
  assert.equal(next.status, "pending");
  assert.equal(next.lastError, null);
});

test("after the server applies a change", () => {
  const rec = coalesce(undefined, incoming("op1", 1), "t1");
  assert.equal(afterApplied(rec, "op1", 2), "delete");
  // edited again while in flight → keep, rebased
  const edited = coalesce(rec, incoming("op2"), "t2");
  const next = afterApplied(edited, "op1", 2);
  assert.ok(next && next !== "delete");
  assert.equal((next as OutboxRecord).baseVersion, 2);
  assert.equal(afterApplied(undefined, "op1", 2), null);
});

test("backoff doubles and caps at 5 minutes", () => {
  assert.equal(backoffDelay(0), 2000);
  assert.equal(backoffDelay(1), 4000);
  assert.equal(backoffDelay(3), 16000);
  assert.equal(backoffDelay(50), 300000);
});

test("temporary server problems recorded by older versions are recognised", async () => {
  const { isTransientError } = await import("../lib/sync/outbox.ts");
  assert.equal(isTransientError("Could not find the function public.nl_apply_op(p_entries, p_op) in the schema cache"), true);
  assert.equal(isTransientError("Trip not found on the server yet"), true);
  assert.equal(isTransientError("Expense refers to someone who isn't in this trip"), true);
  assert.equal(isTransientError("TypeError: fetch failed"), true);
  assert.equal(isTransientError("Not allowed"), false);
  assert.equal(isTransientError("The numbers didn't add up, so the server refused it."), false);
  assert.equal(isTransientError(null), false);
});
