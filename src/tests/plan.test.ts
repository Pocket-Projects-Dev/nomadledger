import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { matchPeople, parsePlanFile, planItemsFromFile, whoTicks } from "../lib/plan/import.ts";
import { mapsLink, planCheckId } from "../lib/plan/ids.ts";

const file = {
  app: "nomadledger-plan", format: 1, you: "Kaarthik", people: ["Kaarthik", "Harish", "Hari Varshinii"],
  itinerary: [{ base: "Colombo", checkIn: "2026-12-12", checkOut: "2026-12-14", areas: [{ area: "Colombo", places: ["Lotus Tower", "Galle Face Green"] }] }],
  ideas: ["Cooking class"],
  checklist: [
    { item: "Passport", type: "everyone" }, { item: "Universal adapter", type: "shared" },
    { item: "Wax strips", type: "assigned", for: ["Harish", "Kaarthik"] }, { item: "Pack light", type: "reminder" },
  ],
  documents: [{ title: "Insurance", note: "Policy X" }],
};

test("plan file: parses, people matched by first name, owner via 'you'", () => {
  const r = parsePlanFile(JSON.stringify(file));
  assert.ok(r.ok);
  if (!r.ok) return;
  const m = matchPeople(r.plan, [{ id: "o", displayName: "kaarthikkaty12334", isOwner: true }, { id: "h", displayName: "Harish S", isOwner: false }]);
  assert.equal(m.byName.get("kaarthik"), "o");
  assert.equal(m.byName.get("harish"), "h");
  assert.deepEqual(m.missing, ["Hari Varshinii"]);
});

test("plan file: items come out in order with parents, scopes and assignees", () => {
  const r = parsePlanFile(JSON.stringify(file));
  if (!r.ok) throw new Error(r.error);
  let n = 0;
  const items = planItemsFromFile(r.plan, () => `id${++n}`, (name) => ({ harish: "h", kaarthik: "o" })[name.toLowerCase()]);
  assert.deepEqual(items.map((i) => i.kind), ["base", "place", "place", "idea", "pack", "pack", "pack", "note", "doc"]);
  assert.equal(items[1].parentId, "id1");
  assert.equal(items[1].area, "Colombo");
  assert.deepEqual(items.filter((i) => i.kind === "pack").map((i) => [i.title, i.scope, i.assigneeIds]), [
    ["Passport", "each", []], ["Universal adapter", "shared", []], ["Wax strips", "some", ["h", "o"]],
  ]);
  assert.deepEqual(items.map((i) => i.position), [0, 1, 2, 3, 4, 5, 6, 7, 8]);
});

test("plan file: bad files are refused whole", () => {
  assert.equal(parsePlanFile("nope").ok, false);
  assert.equal(parsePlanFile('{"app":"other"}').ok, false);
  assert.equal(parsePlanFile(JSON.stringify({ ...file, documents: [{ title: "x", url: "javascript:alert(1)" }] })).ok, false);
});

test("the Sri Lanka plan file is valid and complete", () => {
  const r = parsePlanFile(readFileSync(new URL("../../docs/plans/sri-lanka-2026.json", import.meta.url), "utf8"));
  if (!r.ok) throw new Error(r.error);
  assert.equal(r.plan.people.length, 11);
  assert.deepEqual(r.plan.itinerary.map((b) => [b.base, b.checkIn, b.checkOut]), [["Colombo", "2026-12-12", "2026-12-14"], ["Talpe", "2026-12-14", "2026-12-16"], ["Mirissa", "2026-12-16", "2026-12-18"]]);
  assert.equal(r.plan.itinerary.flatMap((b) => b.areas.flatMap((a) => a.places)).length, 25);
  assert.equal(r.plan.checklist.length, 19);
  assert.ok(!JSON.stringify(r.plan).includes("Gallery Cafe"), "Gallery Cafe was marked 'venam'");
  assert.ok(!/\b[A-Z]\d{7}\b/.test(JSON.stringify(r.plan)), "no passport numbers");
});

test("who ticks: everyone, assigned people, or a shared item's bringer", () => {
  const all = ["a", "b", "c"];
  assert.deepEqual(whoTicks({ kind: "pack", scope: "each", assigneeIds: [] }, all), all);
  assert.deepEqual(whoTicks({ kind: "pack", scope: "some", assigneeIds: ["b"] }, all), ["b"]);
  assert.equal(whoTicks({ kind: "pack", scope: "some", assigneeIds: [] }, all), null);
  assert.equal(whoTicks({ kind: "place", scope: null, assigneeIds: [] }, all), null);
});

test("tick ids are the same from the app and a friend's page", () => {
  assert.equal(planCheckId("item-1", "member-1"), planCheckId("item-1", "member-1"));
  assert.notEqual(planCheckId("item-1", "member-1"), planCheckId("item-1", "member-2"));
  assert.match(planCheckId("i", "m"), /^[0-9a-f-]{36}$/);
  assert.equal(mapsLink("Lotus Tower", "Colombo", "Sri Lanka"), "https://www.google.com/maps/search/?api=1&query=Lotus%20Tower%2C%20Colombo%2C%20Sri%20Lanka");
});

import { isNow, nightsBetween, packLabel, phoneIn, sortStops, stopDates } from "../lib/plan/format.ts";

test("the Sri Lanka plan has all three booked stays with host numbers", () => {
  const r = parsePlanFile(readFileSync(new URL("../../docs/plans/sri-lanka-2026.json", import.meta.url), "utf8"));
  assert.ok(r.ok);
  let n = 0;
  const items = planItemsFromFile(r.plan, () => `id-${n++}`, () => "m");
  const stays = items.filter((i) => i.kind === "stay");
  assert.deepEqual(stays.map((s) => [s.title, s.startsOn, s.endsOn]), [
    ["Seed Home (5 bedrooms)", "2026-12-12", "2026-12-14"],
    ["The Flute Mansion", "2026-12-14", "2026-12-16"],
    ["Mamma Mia Mirissa (5 rooms)", "2026-12-16", "2026-12-18"],
  ]);
  assert.deepEqual(stays.map((s) => phoneIn(s.note)), ["+94779811064", "+94773772732", "+94770732287"]);
  // The address is the first line, so the map link finds the place, not the host's phone.
  assert.equal(stays[2].note?.split("\n")[0], "Kolaniya Road, Mirissa 81740");
  assert.match(stays[2].note ?? "", /HMMBA23FXW/);
  for (const s of stays) assert.equal(s.parentId, items.find((b) => b.kind === "base" && b.title === ["Colombo", "Talpe", "Mirissa"][stays.indexOf(s)])?.id);
});

test("plan display: nights, stop order, today, phone numbers", () => {
  assert.equal(nightsBetween("2026-12-12", "2026-12-14"), 2);
  assert.equal(nightsBetween("2026-12-31", "2027-01-02"), 2);
  assert.match(stopDates({ startsOn: "2026-12-16", endsOn: "2026-12-18" }), /2 nights$/);
  assert.doesNotMatch(stopDates({ startsOn: "2026-12-16", endsOn: "2026-12-16" }), /night/);
  assert.equal(stopDates({ startsOn: null, endsOn: null }), "");
  assert.deepEqual(sortStops([
    { startsOn: null, position: 0, t: "c" }, { startsOn: "2026-12-14", position: 5, t: "b" }, { startsOn: "2026-12-12", position: 9, t: "a" },
  ]).map((x) => x.t), ["a", "b", "c"]);
  assert.equal(isNow({ startsOn: "2026-12-12", endsOn: "2026-12-14" }, "2026-12-14"), true);
  assert.equal(isNow({ startsOn: "2026-12-12", endsOn: "2026-12-14" }, "2026-12-15"), false);
  assert.equal(phoneIn("Check-in 2:00 PM · Sat 12 Dec\nConfirmation: HM9ZRXJ555"), null);
  assert.equal(phoneIn("Host: +91 98400-12345"), "+919840012345");
});

test("packing labels say who's bringing shared things", () => {
  const ids = ["a", "b", "c"];
  const nameOf = (id: string) => ({ a: "You", b: "Harish", c: "Divya" })[id] ?? "?";
  assert.equal(packLabel({ kind: "pack", scope: "each", assigneeIds: [] }, ids, ["a", "b"], nameOf), "2/3");
  assert.equal(packLabel({ kind: "pack", scope: "some", assigneeIds: ["a", "b"] }, ids, ["a", "c"], nameOf), "1/2");
  assert.equal(packLabel({ kind: "pack", scope: "some", assigneeIds: [] }, ids, ["c"], nameOf), "1 packed · if you need it");
  assert.equal(packLabel({ kind: "pack", scope: "shared", assigneeIds: [] }, ids, [], nameOf), "Who's bringing it?");
  assert.equal(packLabel({ kind: "pack", scope: "shared", assigneeIds: [] }, ids, ["b"], nameOf), "Harish has it");
  assert.equal(packLabel({ kind: "pack", scope: "shared", assigneeIds: ["a"] }, ids, [], nameOf), "You bring it");
  assert.equal(packLabel({ kind: "pack", scope: "shared", assigneeIds: ["c"] }, ids, [], nameOf), "Divya brings it");
});

import { buildBackup, parseBackup } from "../lib/local/backup.ts";

test("backups carry the plan and refuse plan rows from another trip", () => {
  const T = "aaaaaaaa-0000-4000-8000-000000000001", A = "cccccccc-0000-4000-8000-000000000001";
  const I = "dddddddd-0000-4000-8000-000000000001";
  const base = {
    exportedAt: "2026-12-08T10:00:00.000Z", account: "k@example.com", profile: { displayName: "K", upiId: null, homeCurrency: "INR" },
    trips: [{ id: T, name: "Sri Lanka", emoji: "🌴", baseCurrency: "INR", startDate: null, endDate: null, simplifyDebts: true, shareToken: null, budget: null, version: 1, deleted: false, updatedAt: "" }],
    members: [{ id: A, tripId: T, displayName: "Me", upiId: null, isOwner: true, version: 1, deleted: false, updatedAt: "" }],
    expenses: [], settlements: [],
  };
  const item = { id: I, tripId: T, kind: "place" as const, parentId: null, area: "Colombo", title: "Lotus Tower", note: null, url: null, startsOn: null, endsOn: null, scope: null, assigneeIds: [], position: 0, addedBy: null, version: 1, deleted: false, createdAt: "", updatedAt: "" };
  const check = { id: "eeeeeeee-0000-4000-8000-000000000001", tripId: T, itemId: I, memberId: A, checked: true, version: 1, updatedAt: "" };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const r = parseBackup(JSON.stringify(buildBackup({ ...base, planItems: [item], planChecks: [check] } as any)));
  assert.ok(r.ok);
  assert.equal(r.backup.planItems?.[0].title, "Lotus Tower");
  assert.equal(r.backup.planChecks?.[0].checked, true);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const bad = parseBackup(JSON.stringify(buildBackup({ ...base, planItems: [{ ...item, tripId: "ffffffff-0000-4000-8000-000000000001" }] } as any)));
  assert.equal(bad.ok, false);
});
