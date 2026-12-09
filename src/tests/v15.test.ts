import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeCursors, encodeCursors, nextTripCursors, seedTripCursors, tripOfRow } from "../lib/sync/cursors.ts";
import { asViewer, meOf, organisedBy, organiserFromRow, ownsTrip } from "../lib/organisers.ts";
import { tripFromRow } from "../lib/local/rows.ts";
import type { LocalMember } from "../lib/local/types.ts";

const A = "11111111-0000-4000-8000-00000000000a"; // Kaarthik's trip (organiser on it)
const B = "11111111-0000-4000-8000-00000000000b"; // Harish's own trip
const C = "11111111-0000-4000-8000-00000000000c"; // a trip the phone has never seen

/* ---------------------------------------------------------------- per-trip cursors */
test("tripOfRow: trips rows are their own trip, others use trip_id", () => {
  assert.equal(tripOfRow({ id: A, server_seq: 1 }), A);
  assert.equal(tripOfRow({ id: "x", trip_id: B, server_seq: 1 }), B);
});

test("each trip's cursor moves only with its own rows (the interleaving fix)", () => {
  // Trip B has an open write holding number 32; trip A's 34 committed first.
  const r = nextTripCursors({ [A]: 30, [B]: 31 }, [A, B], [[{ id: A, server_seq: 34 }], []], 500);
  assert.deepEqual(r.cursors, { [A]: 34, [B]: 31 });
  assert.equal(r.more, false);
  // Next pull still asks B for everything after 31, so 32 comes down.
});

test("a trip new to the phone starts at 0; trips no longer visible drop out", () => {
  const r = nextTripCursors({ [A]: 40, [B]: 41 }, [A, C], [[{ id: "m1", trip_id: C, server_seq: 5 }, { id: "m2", trip_id: C, server_seq: 9 }]], 500);
  assert.deepEqual(r.cursors, { [A]: 40, [C]: 9 });
});

test("rows of a trip not visible are ignored", () => {
  const r = nextTripCursors({}, [A], [[{ id: "m", trip_id: B, server_seq: 99 }]], 500);
  assert.deepEqual(r.cursors, { [A]: 0 });
});

test("a full table caps every trip's cursor at its last row and asks for more", () => {
  const full = [{ id: "e1", trip_id: A, server_seq: 10 }, { id: "e2", trip_id: B, server_seq: 20 }];
  const other = [{ id: "m1", trip_id: A, server_seq: 15 }, { id: "m2", trip_id: B, server_seq: 25 }];
  const r = nextTripCursors({}, [A, B], [full, other], 2);
  assert.equal(r.more, true);
  // Only rows up to 20 are known complete for every trip.
  assert.deepEqual(r.cursors, { [A]: 15, [B]: 20 });
});

test("cursors never go backwards", () => {
  const r = nextTripCursors({ [A]: 50 }, [A], [[{ id: "m", trip_id: A, server_seq: 12 }]], 500);
  assert.equal(r.cursors[A], 50);
});

test("cursor encoding round-trips and drops junk", () => {
  const c = { [A]: 12, [B]: 0 };
  assert.deepEqual(decodeCursors(encodeCursors(c)), c);
  assert.deepEqual(decodeCursors("nope:1,," + A + ":-3," + B + ":x," + C + ":7"), { [C]: 7 });
  assert.deepEqual(decodeCursors(null), {});
});

test("first v15 pull seeds every trip on the phone with the v14 cursor", () => {
  assert.deepEqual(seedTripCursors([A, B], 77), { [A]: 77, [B]: 77 });
  assert.deepEqual(seedTripCursors([], 77), {});
});

/* ---------------------------------------------------------------- "me" */
const m = (id: string, isOwner = false, deleted = false): LocalMember => ({ id, tripId: A, displayName: id, upiId: null, isOwner, version: 1, deleted, updatedAt: "" });
const members = [m("kaarthik", true), m("harish"), m("divya")];
const organisers = [organiserFromRow({ trip_id: A, member_id: "harish", user_id: "u-harish", added_at: "2026-12-09T10:00:00Z" })];

test("ownsTrip: own trips, and trips made here not yet pulled back", () => {
  assert.equal(ownsTrip({ ownerId: "u-k" }, "u-k"), true);
  assert.equal(ownsTrip({ ownerId: "u-k" }, "u-harish"), false);
  assert.equal(ownsTrip({}, "u-harish"), true);
  assert.equal(ownsTrip(undefined, "u-k"), false);
});

test("meOf: owner is the is_owner member; organiser is their picked member", () => {
  assert.equal(meOf({ id: A, ownerId: "u-k" }, members, "u-k", organisers), "kaarthik");
  assert.equal(meOf({ id: A, ownerId: "u-k" }, members, "u-harish", organisers), "harish");
  assert.equal(meOf({ id: A, ownerId: "u-k" }, members, "u-stranger", organisers), null);
  // v14 trips on the phone (no ownerId stored) stay the owner's
  assert.equal(meOf({ id: A }, members, "u-k", []), "kaarthik");
});

test("asViewer: isOwner means me, the real flag is kept", () => {
  const v = asViewer(members, "harish");
  assert.deepEqual(v.map((x) => [x.id, x.isOwner, x.isTripOwner]), [["kaarthik", false, true], ["harish", true, false], ["divya", false, false]]);
  assert.equal(asViewer(members, null).some((x) => x.isOwner), false);
  assert.equal(members[0].isOwner, true, "input untouched");
});

test("organisedBy wording", () => {
  assert.equal(organisedBy("Kaarthik", [], true), "Kaarthik and you");
  assert.equal(organisedBy("Kaarthik", ["Divya"], true), "Kaarthik, Divya and you");
  assert.equal(organisedBy("Kaarthik", ["Divya"], false), "Kaarthik and Divya");
  assert.equal(organisedBy("Kaarthik", [], false), "Kaarthik");
});

test("tripFromRow keeps the owner id when the server sends it", () => {
  assert.equal(tripFromRow({ id: A, owner_id: "u-k", name: "x", version: 1 }).ownerId, "u-k");
  assert.equal("ownerId" in tripFromRow({ id: A, name: "x", version: 1 }), false);
});
