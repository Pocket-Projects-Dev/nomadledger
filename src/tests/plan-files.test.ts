import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parsePin, routeLink, directionsLink, embedLink, embedReferrer, osmEmbedLink, isShortMapLink } from "../lib/plan/pins.ts";
import { noteParts, todayInfo } from "../lib/plan/format.ts";
import { mergePlanItems, matchPeople, parsePlanFile, planItemsFromFile } from "../lib/plan/import.ts";
import { fileHref, guessPerson, guestFileHref, safeFileName, typeOf } from "../lib/plan/fileinfo.ts";
import { canSee, keyMatches, personalKey, resolveViewer, setKeySecretForTests } from "../lib/share/keylogic.ts";

test("map pins: every Google Maps link shape Kaarthik pasted, plus the usual others", () => {
  assert.deepEqual(parsePin("https://www.google.com/maps/search/?api=1&query=6.897078037261963%2C79.88317108154297"), { lat: 6.897078, lng: 79.8831711 });
  assert.deepEqual(parsePin("https://www.google.com/maps/search/?api=1&query=5.9941534%2C80.294136"), { lat: 5.9941534, lng: 80.294136 });
  // The place's own spot (!3d…!4d…) wins over the map's centre (@…).
  assert.deepEqual(parsePin("https://www.google.com/maps/place/5%C2%B057'00.1%22N+80%C2%B027'10.9%22E/@5.9,80.4,17z/data=!3m1!4b1!4m4!3m3!8m2!3d5.950024!4d80.453032?entry=ttu"), { lat: 5.950024, lng: 80.453032 });
  assert.deepEqual(parsePin(`5°57'00.1"N 80°27'10.9"E`), { lat: 5.9500278, lng: 80.4530278 });
  assert.deepEqual(parsePin("33°51'54.5\"S 151°12'35.6\"E"), { lat: -33.8651389, lng: 151.2098889 });
  assert.deepEqual(parsePin("6.9271, 79.8612"), { lat: 6.9271, lng: 79.8612 });
  assert.deepEqual(parsePin("https://maps.google.com/?q=6.9271,79.8612"), { lat: 6.9271, lng: 79.8612 });
  assert.equal(parsePin("Seed Home, Colombo"), null);
  assert.equal(parsePin("95, 80"), null);
  assert.equal(parsePin("0, 0"), null);
  assert.equal(parsePin("https://maps.app.goo.gl/abc123"), null);
  assert.equal(isShortMapLink("https://maps.app.goo.gl/abc123"), true);
  assert.equal(isShortMapLink("https://evil.example/maps.app.goo.gl/"), false);
});

test("map links: directions, the whole route, the embedded map", () => {
  const c = { lat: 6.897078, lng: 79.8831711 }, t = { lat: 5.9941534, lng: 80.294136 }, m = { lat: 5.950024, lng: 80.453032 };
  assert.equal(directionsLink(c), "https://www.google.com/maps/dir/?api=1&destination=6.897078%2C79.8831711");
  assert.equal(routeLink([c, t, m]), "https://www.google.com/maps/dir/?api=1&origin=6.897078%2C79.8831711&destination=5.950024%2C80.453032&waypoints=5.9941534%2C80.294136&travelmode=driving");
  assert.equal(routeLink([c]), null);
  // No key: Google's keyless embed.
  assert.equal(embedLink(c), "https://maps.google.com/maps?q=6.897078%2C79.8831711&z=16&output=embed");
  assert.equal(embedLink(c, { key: "  ", zoom: 15 }), "https://maps.google.com/maps?q=6.897078%2C79.8831711&z=15&output=embed", "a blank key counts as no key");
  // With a key: the official Maps Embed API, key escaped.
  assert.equal(embedLink(c, { key: "AIza+x/y", zoom: 15 }), "https://www.google.com/maps/embed/v1/place?key=AIza%2Bx%2Fy&q=6.897078%2C79.8831711&zoom=15");
  assert.match(embedLink(c, { zoom: 99 }), /&z=21&/);
  // The emergency switch: OpenStreetMap, as in v9, with or without a key.
  assert.equal(embedLink(c, { provider: "osm", key: "AIza" }), "https://www.openstreetmap.org/export/embed.html?bbox=79.877171%2C6.892878%2C79.889171%2C6.901278&layer=mapnik&marker=6.897078%2C79.8831711");
  assert.equal(embedLink(c, { provider: "osm" }), osmEmbedLink(c));
  assert.match(embedLink(c, { provider: "osm", zoom: 15 }), /bbox=79\.871171%2C/, "zooming out widens the OpenStreetMap box");
});

test("map previews: a keyed map sees only our origin (so the key's website rule passes); others see nothing", () => {
  const c = { lat: 6.897078, lng: 79.8831711 };
  assert.equal(embedReferrer(embedLink(c, { key: "AIza" })), "strict-origin");
  assert.equal(embedReferrer(embedLink(c)), "no-referrer");
  assert.equal(embedReferrer(embedLink(c, { provider: "osm" })), "no-referrer");
  // Every map shown on a friend's page or in the app goes through MapPreview, which sets this policy.
  const bits = readFileSync(new URL("../components/PlanBits.tsx", import.meta.url), "utf8");
  assert.match(bits, /referrerPolicy=\{embedReferrer\(src\)\}/);
  const all = ["PlanBits", "PlanTools", "PlanPanel", "GuestPlan"].map((f) => readFileSync(new URL(`../components/${f}.tsx`, import.meta.url), "utf8")).join("\n");
  assert.equal((all.match(/<iframe/g) ?? []).length, 1, "only MapPreview draws a map frame");
});

test("notes: numbers, emails and links become tappable; codes, dates and postcodes don't", () => {
  const plan = JSON.parse(readFileSync(new URL("../../docs/plans/sri-lanka-2026.json", import.meta.url), "utf8"));
  const emergency = plan.documents.find((d: { title: string }) => d.title.startsWith("Emergency")).note as string;
  const tels = noteParts(emergency).filter((p) => p.kind === "tel").map((p) => p.href);
  assert.deepEqual(tels, ["tel:119", "tel:1990", "tel:111", "tel:+94112421052", "tel:+94773727832", "tel:+94112327587", "tel:+912269635374"]);
  const noise = "Policy ACKTR5694230 · 12–18 Dec 2026 · $100,000\nE.D. Dabare Mawatha, Colombo 00500\nConfirmation: HMKQZSD8CS · 11 guests\nCheck-in 2:00 PM Sat 12 Dec";
  assert.deepEqual(noteParts(noise).filter((p) => p.kind !== "text"), []);
  const mixed = noteParts("Mail travelinsurance@acko.com or see https://acko.com/claims.");
  assert.deepEqual(mixed.filter((p) => p.kind !== "text").map((p) => p.href), ["mailto:travelinsurance@acko.com", "https://acko.com/claims"]);
  assert.equal(noteParts(noise).map((p) => p.text).join(""), noise, "nothing is lost when splitting");
});

test("today: countdown, day of the trip, moving days, last day, after", () => {
  const s = [
    { id: "c", title: "Colombo", startsOn: "2026-12-12", endsOn: "2026-12-14" },
    { id: "t", title: "Talpe", startsOn: "2026-12-14", endsOn: "2026-12-16" },
    { id: "m", title: "Mirissa", startsOn: "2026-12-16", endsOn: "2026-12-18" },
  ];
  assert.deepEqual(todayInfo(s, "2026-12-08"), { phase: "before", days: 4, first: { ...s[0], position: 0 } });
  const d3 = todayInfo(s, "2026-12-14");
  assert.ok(d3 && d3.phase === "during");
  assert.equal(d3.day, 3); assert.equal(d3.of, 7); assert.equal(d3.tonight?.id, "t"); assert.equal(d3.moving?.from.id, "c"); assert.equal(d3.moving?.to.id, "t");
  const d4 = todayInfo(s, "2026-12-15");
  assert.ok(d4 && d4.phase === "during" && d4.moving === null && d4.tonight?.id === "t");
  const d7 = todayInfo(s, "2026-12-18");
  assert.ok(d7 && d7.phase === "during" && d7.tonight === null && d7.moving === null);
  assert.deepEqual(todayInfo(s, "2026-12-19"), { phase: "after" });
  assert.equal(todayInfo([{ id: "x", title: "Undated", startsOn: null, endsOn: null }], "2026-12-08"), null);
});

test("the Sri Lanka file: pinned stays, emergency numbers, the policy PDF only for the 8 insured", () => {
  const r = parsePlanFile(readFileSync(new URL("../../docs/plans/sri-lanka-2026.json", import.meta.url), "utf8"));
  assert.ok(r.ok);
  const people = r.plan.people.map((n, i) => ({ id: `m${i}`, displayName: n, isOwner: i === 0 }));
  const { byName } = matchPeople(r.plan, people);
  let n = 0;
  const items = planItemsFromFile(r.plan, () => `id-${n++}`, (x) => byName.get(x.trim().toLowerCase()));
  const stays = items.filter((i) => i.kind === "stay");
  assert.deepEqual(stays.map((s) => [s.lat, s.lng]), [[6.897078, 79.8831711], [5.9941534, 80.294136], [5.950024, 80.453032]]);
  const policy = items.find((i) => i.title === "Acko policy (PDF)")!;
  assert.deepEqual(policy.assigneeIds.map((id) => people.find((p) => p.id === id)!.displayName),
    ["Kaarthik", "Harish", "Malavikaa", "Shreevarshini", "Nivetha", "Arunkumaar", "Harsha", "Hari Varshinii"]);
  for (const d of items.filter((i) => i.kind === "doc" && i.title !== "Acko policy (PDF)")) assert.deepEqual(d.assigneeIds, [], `${d.title} is for everyone`);
  assert.ok(items.some((i) => i.title === "Emergency numbers (Sri Lanka)"));
});

test("re-importing updates what's there: pins and details in, nothing duplicated, nothing wiped", () => {
  const r = parsePlanFile(readFileSync(new URL("../../docs/plans/sri-lanka-2026.json", import.meta.url), "utf8"));
  assert.ok(r.ok);
  let n = 0;
  const first = planItemsFromFile(r.plan, () => `old-${n++}`, () => undefined);
  // What a v8 import left behind: no pins, no emergency doc; one note edited in the app; one place added by a friend.
  const existing = first.filter((i) => i.title !== "Emergency numbers (Sri Lanka)" && i.title !== "Acko policy (PDF)").map((i) => ({
    ...i, lat: null, lng: null, deleted: false as boolean,
    note: i.title === "Curry Pot Restaurant" ? "Try the crab curry" : i.note,
  }));
  existing.push({ ...existing.find((i) => i.kind === "place")!, id: "friend-1", title: "Talpe natural pool at low tide", note: null });
  const surfing = existing.find((i) => i.title === "Surfing")!;
  surfing.deleted = true; // removed in the app on purpose
  let m = 0;
  const again = planItemsFromFile(r.plan, () => `new-${m++}`, () => undefined);
  const { create, update } = mergePlanItems(again, existing);
  assert.deepEqual(create.map((c) => c.title).sort(), ["Acko policy (PDF)", "Emergency numbers (Sri Lanka)"]);
  const stayUpdates = update.filter((u) => existing.find((e) => e.id === u.id)!.kind === "stay");
  assert.equal(stayUpdates.length, 3);
  for (const u of stayUpdates) assert.ok(u.patch.lat && u.patch.lng, "stays get their pins");
  assert.ok(!update.some((u) => u.id === existing.find((e) => e.title === "Curry Pot Restaurant")!.id), "an app edit isn't overwritten by a blank in the file");
  assert.ok(!update.some((u) => u.id === "friend-1"), "friends' additions are left alone");
  assert.ok(!create.some((c) => c.title === "Surfing") && !update.some((u) => u.id === surfing.id), "a removed place stays removed");
  // Running it twice changes nothing more.
  const after: Array<Parameters<typeof mergePlanItems>[1][number]> = [
    ...existing.map((e) => ({ ...e, ...(update.find((u) => u.id === e.id)?.patch ?? {}) })),
    ...create.map((c) => ({ ...c, deleted: false })),
  ];
  let k = 0;
  const third = mergePlanItems(planItemsFromFile(r.plan, () => `x-${k++}`, () => undefined), after);
  assert.deepEqual([third.create.length, third.update.length], [0, 0]);
});

test("files: names, types, who an ETA belongs to, addresses", () => {
  assert.equal(safeFileName("Harish ETA (final) — 2026.PDF"), "Harish-ETA-final-2026.pdf");
  assert.equal(safeFileName("../../etc/passwd"), "etc-passwd");
  assert.equal(typeOf({ name: "x.HEIC", type: "" }), "image/heic");
  assert.equal(typeOf({ name: "x.pdf", type: "application/pdf" }), "application/pdf");
  assert.equal(typeOf({ name: "x.exe", type: "application/x-msdownload" }), null);
  assert.equal(typeOf({ name: "x.svg", type: "image/svg+xml" }), null, "no SVG: it can carry scripts");
  const people = ["Kaarthik", "Harish", "Hari Varshinii", "Harsha", "Divya", "Deepthi"].map((d, i) => ({ id: `m${i}`, displayName: d }));
  assert.equal(guessPerson("ETA_Harish_K.pdf", people)?.displayName, "Harish");
  assert.equal(guessPerson("harsha-eta.pdf", people)?.displayName, "Harsha");
  assert.equal(guessPerson("ETA Hari.pdf", people)?.displayName, "Hari Varshinii");
  assert.equal(guessPerson("1796723104425727.pdf", people), null);
  const item = { id: "i1", version: 3, filePath: "t/i1/m1abc-eta.pdf" };
  assert.equal(fileHref(item, null), "/api/plan/file/i1?v=m1abc-eta.pdf");
  assert.equal(fileHref(item, { token: "tok", memberId: "me", key: "kk" }, true), "/g/tok/file/i1?p=me&k=kk&v=m1abc-eta.pdf&dl=1");
  assert.equal(guestFileHref("tok", item, null), "/g/tok/file/i1?v=m1abc-eta.pdf");
});

test("personal keys: only a person's own link opens their documents", () => {
  setKeySecretForTests("test-secret");
  const T = "bbbbbbbb-0000-4000-8000-000000000001", H = "cccccccc-0000-4000-8000-000000000002", D = "cccccccc-0000-4000-8000-000000000003", O = "cccccccc-0000-4000-8000-000000000001";
  const kH = personalKey(T, H)!;
  assert.equal(kH.length, 16);
  assert.notEqual(kH, personalKey(T, D));
  assert.notEqual(kH, personalKey("bbbbbbbb-0000-4000-8000-000000000002", H), "a new share link changes every key");
  assert.ok(keyMatches(T, H, kH));
  assert.ok(!keyMatches(T, D, kH), "Harish's key doesn't open Divya's page");
  assert.ok(!keyMatches(T, H, kH.slice(0, 15) + (kH[15] === "a" ? "b" : "a")));
  const eta = { kind: "doc", assignee_ids: [H] };
  const all = { kind: "doc", assignee_ids: [] };
  // Harish's own link
  assert.ok(canSee(eta, resolveViewer(T, { p: H, k: kH }, null), O));
  // someone tapping "Harish" on the group link
  assert.ok(!canSee(eta, resolveViewer(T, { p: H }, null), O));
  assert.ok(canSee(all, resolveViewer(T, { p: H }, null), O));
  // Divya with her own key still can't open Harish's ETA
  assert.ok(!canSee(eta, resolveViewer(T, { p: D, k: personalKey(T, D)! }, null), O));
  // the owner's own key opens everything
  assert.ok(canSee(eta, resolveViewer(T, { p: O, k: personalKey(T, O)! }, null), O));
  // remembered on the phone, then the plain group link
  assert.ok(canSee(eta, resolveViewer(T, {}, `${H}.${kH}`), O));
  // remembered with key, then tapping his own name (no k): still him
  assert.ok(canSee(eta, resolveViewer(T, { p: H }, `${H}.${kH}`), O));
  // remembered key doesn't transfer to someone else's name
  assert.ok(!canSee({ kind: "doc", assignee_ids: [D] }, resolveViewer(T, { p: D }, `${H}.${kH}`), O));
  // forged cookie
  assert.ok(!canSee(eta, resolveViewer(T, {}, `${H}.AAAAAAAAAAAAAAAA`), O));
  // non-documents are always visible
  assert.ok(canSee({ kind: "stay", assignee_ids: [H] }, resolveViewer(T, {}, null), O));
  setKeySecretForTests("");
  assert.equal(personalKey(T, H), null, "no secret on the server: no keys at all");
  assert.ok(!keyMatches(T, H, ""));
});

import { applyQueue, enqueue, readQueue, writeQueue, type Queued } from "../lib/plan/guestQueue.ts";

test("friends offline: ticks and adds wait on the phone and show straight away", () => {
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  let q: Queued[] = [];
  q = enqueue(q, { qid: "1", action: "check", itemId: "lotus", checked: true, group: true });
  q = enqueue(q, { qid: "2", action: "check", itemId: "lotus", checked: false, group: true });
  q = enqueue(q, { qid: "3", action: "add", id: "new-1", kind: "idea", title: "Night market", parentId: null, area: null });
  assert.deepEqual(q.map((x) => x.qid), ["2", "3"], "only the latest tick per item is kept");
  writeQueue(storage, "k", q);
  assert.deepEqual(readQueue(storage, "k"), q, "survives a reload");
  writeQueue(storage, "k", []);
  assert.equal(store.has("k"), false, "an empty queue leaves nothing behind");
  assert.deepEqual(readQueue({ getItem: () => "not json" }, "k"), []);
  const base = { id: "lotus", tripId: "t", kind: "place" as const, parentId: null, area: null, title: "Lotus Tower", note: null, url: null, startsOn: null, endsOn: null, scope: null, assigneeIds: [], position: 4, addedBy: null, version: 1, deleted: false, createdAt: "", updatedAt: "" };
  const shown = applyQueue([base], [{ itemId: "lotus", memberId: "kaarthik", checked: true }], q, "harish", "t");
  assert.deepEqual(shown.checks.filter((c) => c.checked), [], "a waiting untick clears the place for everyone on screen too");
  const idea = shown.items.find((i) => i.id === "new-1")!;
  assert.equal(idea.addedBy, "harish");
  assert.equal(idea.position, 5);
  // once the server has it, it isn't shown twice
  assert.equal(applyQueue([base, { ...idea, version: 1 }], [], q, "harish", "t").items.filter((i) => i.id === "new-1").length, 1);
});

import { nearly, searchPlan } from "../lib/plan/search.ts";
import { compass, distanceKm, fitProjection, kmText, scaleBar } from "../lib/plan/geo.ts";

test("trip search: names, areas, notes, typos; nothing from removed items", () => {
  const r = parsePlanFile(readFileSync(new URL("../../docs/plans/sri-lanka-2026.json", import.meta.url), "utf8"));
  assert.ok(r.ok);
  let n = 0;
  const items = planItemsFromFile(r.plan, () => `id-${n++}`, () => undefined).map((i) => ({ ...i, tripId: "t", addedBy: null, version: 1, deleted: false, createdAt: "", updatedAt: "" }));
  const top = (q: string) => searchPlan(items, q)[0]?.item.title;
  assert.equal(top("lotus"), "Lotus Tower");
  assert.deepEqual(searchPlan(items, "galle fort").slice(0, 2).map((h) => h.item.title).sort(), ["Galle Fort Mansion Museum", "Wander around Galle Fort"]);
  assert.equal(top("snorkeling"), "Snorkelling at Dalawella", "one-letter typo forgiven");
  assert.equal(top("dalawela"), "Snorkelling at Dalawella", "a dropped letter too");
  assert.equal(top("whale"), "Blue whale watching");
  assert.equal(top("flute"), "The Flute Mansion");
  assert.equal(searchPlan(items, "HMKQZSD8CS")[0]?.item.title, "Seed Home (5 bedrooms)", "booking codes inside notes are searchable");
  assert.equal(top("ambulance"), "Emergency numbers (Sri Lanka)");
  assert.equal(top("passport"), "Passport");
  const unawatuna = searchPlan(items, "unawatuna").map((h) => h.item.title);
  assert.ok(unawatuna.includes("Jungle Beach"), "the area finds its places");
  assert.equal(searchPlan(items, "zzzz").length, 0);
  assert.equal(searchPlan(items, "  ").length, 0);
  const gone = items.map((i) => (i.title === "Lotus Tower" ? { ...i, deleted: true } : i));
  assert.equal(searchPlan(gone, "lotus").length, 0);
  assert.ok(nearly("snorkeling", "snorkling") && nearly("gale", "galle") && nearly("mirssa", "mirissa") && !nearly("colombo", "kandy"));
});

test("offline map maths: distance, direction, scale", () => {
  const colombo = { lat: 6.897078, lng: 79.8831711 }, mirissa = { lat: 5.950024, lng: 80.453032 }, talpe = { lat: 5.9941534, lng: 80.294136 };
  const d = distanceKm(colombo, mirissa);
  assert.ok(d > 120 && d < 125, `Colombo to Mirissa as the crow flies ≈ 122 km (got ${d.toFixed(1)})`);
  assert.equal(compass(colombo, mirissa), "SE");
  assert.equal(compass(mirissa, talpe), "W");
  assert.equal(kmText(0.234), "230 m");
  assert.equal(kmText(2.34), "2.3 km");
  assert.equal(kmText(23.4), "23 km");
  const p = fitProjection([colombo, talpe, mirissa], 340, 300);
  for (const pt of [colombo, talpe, mirissa]) {
    assert.ok(p.x(pt) >= 27 && p.x(pt) <= 313 && p.y(pt) >= 27 && p.y(pt) <= 273, "every pin inside the box");
  }
  assert.ok(p.y(colombo) < p.y(mirissa), "north is up");
  assert.ok(p.x(colombo) < p.x(mirissa), "east is right");
  const px = Math.hypot(p.x(colombo) - p.x(mirissa), p.y(colombo) - p.y(mirissa));
  assert.ok(Math.abs(px * p.kmPerPx - d) / d < 0.02, "the scale matches real distance");
  const bar = scaleBar(p.kmPerPx);
  assert.ok([10, 20, 50].includes(bar.km) && bar.px <= 110);
  const one = fitProjection([colombo], 340, 300);
  assert.ok(Math.abs(one.x(colombo) - 170) < 1 && Math.abs(one.y(colombo) - 150) < 1, "a single pin sits in the middle");
});

import { parsePlaces, placesQuery, searchPlaces } from "../lib/plan/places.ts";

test("place search: OpenStreetMap results, cached, spaced out, fails gently", async () => {
  const sample = [
    { lat: "6.9271", lon: "79.8577", name: "Lotus Tower", display_name: "Lotus Tower, D. R. Wijewardena Mawatha, Colombo, Western Province, Sri Lanka", type: "tower" },
    { lat: "x", lon: "1", name: "broken" },
    { lat: "6.03", lon: "80.21", name: "", display_name: "Galle Fort, Galle, Sri Lanka", type: "fort" },
  ];
  assert.deepEqual(parsePlaces(sample), [
    { name: "Lotus Tower", address: "D. R. Wijewardena Mawatha, Colombo, Western Province, Sri Lanka", lat: 6.9271, lng: 79.8577, kind: "tower" },
    { name: "Galle Fort", address: "Galle, Sri Lanka", lat: 6.03, lng: 80.21, kind: "fort" },
  ]);
  assert.deepEqual(parsePlaces({ error: "x" }), []);
  const u = placesQuery("lotus tower", { lat: 6.9, lng: 79.9 });
  assert.equal(u.host, "nominatim.openstreetmap.org");
  assert.equal(u.searchParams.get("viewbox"), "78.4000,8.4000,81.4000,5.4000");
  let calls = 0;
  let t = 1_000_000;
  const fake = (async () => { calls++; return new Response(JSON.stringify(sample), { status: 200 }); }) as typeof fetch;
  const a = await searchPlaces("Lotus  Tower", null, fake, () => t);
  const b = await searchPlaces("lotus tower", null, fake, () => t);
  assert.ok(a.ok && b.ok && a.results.length === 2);
  assert.equal(calls, 1, "the same search is answered from the cache");
  assert.deepEqual(await searchPlaces("x", null, fake, () => t), { ok: true, results: [] }, "too short to search");
  t += 5000;
  const down = (async () => { throw new Error("no network"); }) as typeof fetch;
  const c = await searchPlaces("jungle beach", null, down, () => t);
  assert.deepEqual(c, { ok: false, error: "Couldn't reach map search. Check your signal." });
  t += 5000;
  const busy = (async () => new Response("", { status: 429 })) as typeof fetch;
  const d = await searchPlaces("mirissa", null, busy, () => t);
  assert.ok(!d.ok && d.error.includes("busy"));
});

test("v18 replace the itinerary: old places go, stays, packing and documents stay", () => {
  const oldP = parsePlanFile(readFileSync(new URL("../../docs/plans/sri-lanka-2026.json", import.meta.url), "utf8"));
  const newP = parsePlanFile(readFileSync(new URL("../../docs/plans/sri-lanka-itinerary-v18.json", import.meta.url), "utf8"));
  assert.ok(oldP.ok && newP.ok);
  let n = 0;
  const existing = planItemsFromFile(oldP.plan, () => `old-${n++}`, () => undefined).map((i) => ({ ...i, deleted: false }));
  existing.push({ ...existing.find((i) => i.kind === "place")!, id: "gone", title: "Already removed", deleted: true });
  let m = 0;
  const { create, update, stale } = mergePlanItems(planItemsFromFile(newP.plan, () => `new-${m++}`, () => undefined), existing);
  const kinds = new Set(stale.map((id) => existing.find((e) => e.id === id)!.kind));
  assert.deepEqual([...kinds], ["place"], "only places here: the three stops and stays are in both files");
  assert.ok(!stale.includes("gone"), "something already removed isn't removed again");
  assert.ok(existing.filter((e) => ["pack", "doc", "idea", "note"].includes(e.kind)).every((e) => !stale.includes(e.id)));
  assert.equal(create.length, 44);
  assert.ok(create.every((c) => c.kind === "place" && c.parentId && c.parentId.startsWith("old-")), "new places hang off the existing stops");
  assert.ok(create.some((c) => c.area === "Day 4 · Tue 15 Dec" && /Jewellery workshop/.test(c.title)));
  assert.equal(update.length, 0);
});
