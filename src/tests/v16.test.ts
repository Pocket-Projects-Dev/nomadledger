import { test } from "node:test";
import assert from "node:assert/strict";
import { applyOps, type ApplyDeps } from "../lib/sync/apply.ts";
import { classifyDbError } from "../lib/sync/classify.ts";

const TRIP = "11111111-1111-4111-8111-111111111111";
const A = "22222222-2222-4222-8222-222222222222";
const memberOp = { opId: "aaaaaaaa-0000-4000-8000-000000000001", entity: "member", entityId: A, baseVersion: 0, deleted: false, clientTs: "2026-12-10T10:00:00Z", data: { tripId: TRIP, displayName: "A", upiId: null, isOwner: false } };

function deps(over: Partial<ApplyDeps>): ApplyDeps & { calls: number } {
  const d = {
    calls: 0,
    loadTrip: async () => ({ trip: null, error: null }),
    async applyOp() { d.calls++; return { data: { status: "applied", version: 1, row: {} }, error: null }; },
    ...over,
  };
  return d as ApplyDeps & { calls: number };
}

test("trip exists but this account can't see it (removed organiser): rejected, nothing written", async () => {
  const d = deps({ loadTrip: async () => ({ trip: null, error: null, noAccess: true }) });
  const r = await applyOps([memberOp, { ...memberOp, opId: "aaaaaaaa-0000-4000-8000-000000000002" }], d);
  assert.deepEqual(r.results.map((x) => x.status), ["rejected", "rejected"]);
  assert.equal(r.results[0].error, "You no longer have access to this trip.");
  assert.equal(d.calls, 0);
});

test("trip not on the server yet: still waits (retry), as before", async () => {
  const d = deps({ loadTrip: async () => ({ trip: null, error: null }) });
  const r = await applyOps([memberOp], d);
  assert.equal(r.results[0].status, "retry");
  assert.equal(d.calls, 0);
});

test("owner-only refusals from the 015 guards are shown as written", () => {
  const v = classifyDbError({ code: "42501", message: "Only the trip's owner can delete or restore it" });
  assert.equal(v.kind, "reject");
  assert.equal(v.kind === "reject" && v.message, "Only the trip's owner can delete or restore it.");
  const w = classifyDbError({ code: "42501", message: "A trip's owner can't be changed" });
  assert.equal(w.kind === "reject" && w.message, "A trip's owner can't be changed.");
});

test("other permission errors keep the v14 wording", () => {
  const v = classifyDbError({ code: "42501", message: "new row violates row-level security policy" });
  assert.equal(v.kind === "reject" && v.message, "Not allowed: this trip belongs to a different account.");
});

import { lostTrips } from "../lib/organisers.ts";
test("lostTrips: which trips leave the phone (v16.1)", () => {
  const me = "u-me", other = "u-k";
  const trips = [
    { id: "own-live", ownerId: me, version: 3 },          // visible: stays
    { id: "own-gone", ownerId: me, version: 3 },          // deleted in Supabase: goes
    { id: "v14-gone", version: 2 },                       // pulled under v14 (no ownerId), gone: goes
    { id: "made-here", version: 0 },                      // never synced: stays
    { id: "organised", ownerId: other, version: 5 },      // no longer organiser: goes
    { id: "organised-live", ownerId: other, version: 5 }, // still organiser: stays
  ];
  const r = lostTrips(trips, ["own-live", "organised-live"], me);
  assert.deepEqual(r.map((x) => [x.trip.id, x.why]), [["own-gone", "deleted"], ["v14-gone", "deleted"], ["organised", "removed"]]);
  assert.deepEqual(lostTrips(trips, trips.map((t) => t.id), me), []);
});
