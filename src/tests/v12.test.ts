import { test } from "node:test";
import assert from "node:assert/strict";
import { addDays, foldLine, googleCalendarLink, icsFile, icsFileName, icsText, stayEvent, stayTimes, stopEvent, tripEvents, type Stay, type Stop } from "../lib/plan/calendar.ts";
import { MAX_WAYPOINTS, areaRoute, nearestOrder } from "../lib/plan/routes.ts";
import { DriveError, FOLDER, SHEET, driveApi, fileUrl } from "../lib/drive/api.ts";
import { backupsFolder, folderStatus, saveExport } from "../lib/drive/exports.ts";

// ---------------------------------------------------------------- calendar
const colomboStop: Stop = { id: "b1", title: "Colombo", startsOn: "2026-12-12", endsOn: "2026-12-14" };
const seedHome: Stay = {
  id: "s1", title: "Seed Home (5 bedrooms)", startsOn: "2026-12-12", endsOn: "2026-12-14", lat: 6.897078, lng: 79.883171,
  note: "E.D. Dabare Mawatha, Colombo 00500\nAirbnb · check-in 2:00 PM Sat 12 Dec · check-out 11:00 AM Mon 14 Dec\nHost: Nishendri · +94 77 981 1064\nConfirmation: HMKQZSD8CS",
};

test("calendar: check-in and check-out times are read from the stay note", () => {
  assert.deepEqual(stayTimes(seedHome.note), { checkIn: "14:00", checkOut: "11:00" });
  assert.deepEqual(stayTimes("check-in 2:00 PM Mon 14 Dec · check-out 12:00 PM Wed 16 Dec"), { checkIn: "14:00", checkOut: "12:00" });
  assert.deepEqual(stayTimes("Check in 15:30, check out 10.00"), { checkIn: "15:30", checkOut: "10:00" });
  assert.deepEqual(stayTimes("check-in 12 am, checkout 9am"), { checkIn: "00:00", checkOut: "09:00" });
  assert.deepEqual(stayTimes("Booked for 10 guests (we're 11): confirm with the host."), { checkIn: null, checkOut: null });
  assert.deepEqual(stayTimes("check-in 3 guests"), { checkIn: null, checkOut: null }, "a bare number isn't a time");
  assert.deepEqual(stayTimes(null), { checkIn: null, checkOut: null });
});

test("calendar: a stay becomes a timed event from check-in to check-out, with the address and map", () => {
  const e = stayEvent(seedHome, colomboStop, "Sri Lanka")!;
  assert.deepEqual([e.start, e.end], [{ date: "2026-12-12", time: "14:00" }, { date: "2026-12-14", time: "11:00" }]);
  assert.equal(e.title, "Seed Home (5 bedrooms) · Colombo");
  assert.equal(e.location, "Seed Home (5 bedrooms), E.D. Dabare Mawatha, Colombo 00500");
  assert.match(e.details, /HMKQZSD8CS/);
  assert.match(e.details, /maps\/search\/\?api=1&query=6\.897078%2C79\.883171/);
  assert.match(e.details, /Trip: Sri Lanka/);
  const u = new URL(googleCalendarLink(e));
  assert.equal(u.origin + u.pathname, "https://calendar.google.com/calendar/render");
  assert.equal(u.searchParams.get("action"), "TEMPLATE");
  assert.equal(u.searchParams.get("dates"), "20261212T140000/20261214T110000");
  assert.equal(u.searchParams.get("location"), "Seed Home (5 bedrooms), E.D. Dabare Mawatha, Colombo 00500");
});

test("calendar: no times → all-day through check-out day; stops without a stay get all-day events", () => {
  const plain = stayEvent({ ...seedHome, note: "Kolaniya Road, Mirissa 81740", lat: null, lng: null }, colomboStop)!;
  assert.deepEqual([plain.start, plain.end], [{ date: "2026-12-12" }, { date: "2026-12-15" }]);
  assert.equal(new URL(googleCalendarLink(plain)).searchParams.get("dates"), "20261212/20261215");
  const noAddress = stayEvent({ ...seedHome, note: "Airbnb · check-in 2 PM · check-out 11 AM", lat: null, lng: null }, colomboStop)!;
  assert.equal(noAddress.location, "Seed Home (5 bedrooms)", "a note line about check-in isn't an address");
  assert.equal(stayEvent({ ...seedHome, startsOn: null }, { ...colomboStop, startsOn: null }), null, "no dates, no event");
  const fromStop = stayEvent({ ...seedHome, startsOn: null, endsOn: null, note: null }, colomboStop)!;
  assert.deepEqual([fromStop.start.date, fromStop.end.date], ["2026-12-12", "2026-12-15"], "dates come from the stop");
  const s = stopEvent({ id: "b2", title: "Talpe", startsOn: "2026-12-14", endsOn: "2026-12-16" }, "Sri Lanka")!;
  assert.deepEqual([s.title, s.start.date, s.end.date], ["Talpe · Sri Lanka", "2026-12-14", "2026-12-17"]);
  assert.equal(addDays("2026-12-31", 1), "2027-01-01");
  const all = tripEvents([colomboStop, { id: "b2", title: "Talpe", startsOn: "2026-12-14", endsOn: "2026-12-16" }, { id: "b3", title: "Someday", startsOn: null, endsOn: null }],
    (id) => (id === "b1" ? seedHome : undefined), "Sri Lanka");
  assert.deepEqual(all.map((e) => e.uid), ["stay-s1", "stop-b2"]);
});

test("calendar: the .ics file is valid RFC 5545 (escaping, folding, CRLF, all-day vs timed)", () => {
  const events = tripEvents([colomboStop, { id: "b2", title: "Talpe", startsOn: "2026-12-14", endsOn: "2026-12-16" }], (id) => (id === "b1" ? seedHome : undefined), "Sri Lanka");
  const ics = icsFile(events, "Sri Lanka", new Date("2026-12-09T01:02:03.456Z"));
  assert.ok(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n"));
  assert.ok(ics.endsWith("END:VCALENDAR\r\n"));
  assert.equal(ics.split("\r\n").filter((l) => l === "BEGIN:VEVENT").length, 2);
  assert.match(ics, /\r\nDTSTART:20261212T140000\r\n/);
  assert.match(ics, /\r\nDTEND:20261214T110000\r\n/);
  assert.match(ics, /\r\nDTSTART;VALUE=DATE:20261214\r\n/);
  assert.match(ics, /\r\nDTEND;VALUE=DATE:20261217\r\n/);
  assert.match(ics, /\r\nDTSTAMP:20261209T010203Z\r\n/);
  assert.match(ics, /\r\nUID:stay-s1@nomadledger\r\n/);
  for (const line of ics.replace(/\r\n /g, "").trimEnd().split("\r\n")) assert.match(line, /^[A-Z-]+[:;]/, `every unfolded line is a property: ${line}`);
  const enc = new TextEncoder();
  for (const line of ics.split("\r\n")) assert.ok(enc.encode(line).length <= 75, `line too long: ${line}`);
  assert.equal(icsText("a,b;c\\d\ne"), "a\\,b\\;c\\\\d\\ne");
  const folded = foldLine("DESCRIPTION:" + "₹".repeat(40));
  assert.ok(folded.split("\r\n ").every((l) => enc.encode(l).length <= 75));
  assert.equal(folded.replace(/\r\n /g, ""), "DESCRIPTION:" + "₹".repeat(40), "unfolds back to the same text, no character split");
  assert.equal(icsFileName("Sri Lanka 2026!"), "sri-lanka-2026-itinerary.ics");
});

// ---------------------------------------------------------------- routes
test("routes: an area's route starts at the stay and visits the nearest place next", () => {
  const stay = { lat: 5.99, lng: 80.29 }; // Talpe
  const far = { lat: 6.03, lng: 80.22 }; // Galle Fort
  const near = { lat: 6.0, lng: 80.25 }; // Unawatuna
  const mid = { lat: 6.01, lng: 80.24 };
  assert.deepEqual(nearestOrder(stay, [far, near, mid]), [near, mid, far]);
  assert.deepEqual(nearestOrder(null, [far, near, mid]), [far, mid, near], "no stay: start at the first place");
  const r = areaRoute(stay, [far, near])!;
  const u = new URL(r.href);
  assert.equal(u.searchParams.get("origin"), "5.99,80.29");
  assert.equal(u.searchParams.get("waypoints"), "6,80.25");
  assert.equal(u.searchParams.get("destination"), "6.03,80.22");
  assert.deepEqual([r.stops, r.left], [2, 0]);
  assert.equal(areaRoute(null, [near]), null, "one point isn't a route");
  assert.equal(areaRoute(stay, [near])!.stops, 1, "stay → one place is");
});

test("routes: long areas are capped at Google's 9 stops in between", () => {
  const many = Array.from({ length: 14 }, (_, i) => ({ lat: 6 + i / 100, lng: 80 }));
  const r = areaRoute({ lat: 5.9, lng: 80 }, many)!;
  assert.equal(r.stops, MAX_WAYPOINTS + 1);
  assert.equal(r.left, 14 - (MAX_WAYPOINTS + 1));
  assert.equal(new URL(r.href).searchParams.get("waypoints")!.split("|").length, MAX_WAYPOINTS);
  const noStay = areaRoute(null, many)!;
  assert.equal(noStay.stops, MAX_WAYPOINTS + 2);
});

// ---------------------------------------------------------------- Drive backups and sheet
type Call = { url: string; init: RequestInit };
const jsonRes = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A tiny fake of the Drive endpoints sync uses, with files in memory. */
function fakeDrive(initial: Array<Record<string, unknown>> = [], opts: { failUpdate?: number } = {}) {
  const files = initial.map((f) => ({ ...f }));
  const calls: Call[] = [];
  let n = 0;
  const f = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(input));
    calls.push({ url: String(input), init });
    const method = init.method ?? "GET";
    if (method === "GET" && url.pathname === "/drive/v3/files") {
      const q = url.searchParams.get("q")!;
      const parents = [...q.matchAll(/'([^']+)' in parents/g)].map((m) => m[1]);
      const noFolders = q.includes("mimeType != ");
      return jsonRes({ files: files.filter((x) => !x.trashed && parents.some((p) => (x.parents as string[]).includes(p)) && (!noFolders || x.mimeType !== FOLDER)) });
    }
    if (method === "POST" && url.pathname === "/drive/v3/files") {
      const meta = JSON.parse(String(init.body));
      const made = { id: `F${++n}`, ...meta, modifiedTime: `2026-12-09T00:00:0${n}Z` };
      files.push(made);
      return jsonRes(made);
    }
    if (method === "POST" && url.pathname === "/upload/drive/v3/files") {
      const body = Buffer.from(init.body as Uint8Array).toString("utf8");
      const meta = JSON.parse(body.split("\r\n\r\n")[1].split("\r\n")[0]);
      const made = { id: `U${++n}`, mimeType: meta.mimeType ?? "application/octet-stream", ...meta, content: body.split("\r\n\r\n")[2]?.split("\r\n--")[0], modifiedTime: `2026-12-09T00:00:1${n}Z` };
      files.push(made);
      return jsonRes(made);
    }
    if (method === "PATCH" && url.pathname.startsWith("/upload/drive/v3/files/")) {
      if (opts.failUpdate) return jsonRes({ error: { code: opts.failUpdate, message: "nope" } }, opts.failUpdate);
      const id = decodeURIComponent(url.pathname.split("/").pop()!);
      const file = files.find((x) => x.id === id)!;
      file.content = Buffer.from(init.body as Uint8Array).toString("utf8");
      return jsonRes(file);
    }
    if (method === "PATCH" && url.pathname.startsWith("/drive/v3/files/")) {
      const id = decodeURIComponent(url.pathname.split("/").pop()!);
      const file = files.find((x) => x.id === id)!;
      const props = JSON.parse(String(init.body)).appProperties as Record<string, string | null>;
      const next = { ...(file.appProperties as Record<string, string>) };
      for (const [k, v] of Object.entries(props)) { if (v === null) delete next[k]; else next[k] = v; }
      file.appProperties = next;
      return jsonRes({ id });
    }
    return jsonRes({ error: { code: 404 } }, 404);
  }) as typeof fetch;
  return { api: driveApi("tok", f), files, calls };
}

const TRIP = "aaaaaaaa-0000-4000-8000-000000000001";

test("exports: Backups/ is made once inside the trip folder, tagged so sync skips it", async () => {
  const d = fakeDrive([{ id: "ROOT", name: "NomadLedger · Sri Lanka", mimeType: FOLDER, parents: ["MY"], appProperties: { nlTrip: TRIP, nlRole: "root" } }]);
  const a = await backupsFolder(d.api, "ROOT", TRIP);
  const b = await backupsFolder(d.api, "ROOT", TRIP);
  assert.equal(a, b);
  const folder = d.files.find((f) => f.id === a)!;
  assert.deepEqual([folder.name, folder.mimeType, folder.parents, folder.appProperties], ["Backups", FOLDER, ["ROOT"], { nlTrip: TRIP, nlRole: "backups" }]);
});

test("exports: the expense CSV becomes a Google Sheet, then is refreshed in place (no BOM, same file)", async () => {
  const d = fakeDrive();
  const first = await saveExport(d.api, { rootId: "ROOT", tripId: TRIP, tripName: "Sri Lanka", kind: "sheet", content: "﻿Date,What\r\n2026-12-12,Dinner\r\n" });
  const sheet = d.files.find((f) => f.id === first.id)!;
  assert.deepEqual([sheet.name, sheet.mimeType, sheet.appProperties], ["Sri Lanka · expenses", SHEET, { nlTrip: TRIP, nlRole: "sheet" }]);
  assert.equal(first.url, `https://docs.google.com/spreadsheets/d/${first.id}/edit`);
  const upload = d.calls.find((c) => c.url.includes("uploadType=multipart"))!;
  const body = Buffer.from(upload.init.body as Uint8Array).toString("utf8");
  assert.match(body, /content-type: text\/csv\r\n\r\nDate,What/, "sent as CSV, BOM removed");
  const again = await saveExport(d.api, { rootId: "ROOT", tripId: TRIP, tripName: "Sri Lanka", kind: "sheet", content: "Date,What\r\n2026-12-13,Lunch\r\n" });
  assert.equal(again.id, first.id, "same sheet, updated");
  assert.match(String(sheet.content), /Lunch/);
  assert.equal(d.files.filter((f) => f.appProperties && (f.appProperties as Record<string, string>).nlRole === "sheet").length, 1);
});

test("exports: the backup JSON is updated in place; if Drive refuses, a new one replaces it and the old one is untagged", async () => {
  const d = fakeDrive();
  const one = await saveExport(d.api, { rootId: "ROOT", tripId: TRIP, tripName: "Sri Lanka", kind: "backup", content: '{"app":"nomadledger"}' });
  const file = d.files.find((f) => f.id === one.id)!;
  assert.deepEqual([file.name, file.appProperties], ["NomadLedger backup (all trips).json", { nlTrip: TRIP, nlRole: "backup" }]);
  assert.equal(one.url, `https://drive.google.com/file/d/${one.id}/view`);
  const two = await saveExport(d.api, { rootId: "ROOT", tripId: TRIP, tripName: "Sri Lanka", kind: "backup", content: '{"app":"nomadledger","v":2}' });
  assert.equal(two.id, one.id);

  const broken = fakeDrive(d.files, { failUpdate: 403 });
  const three = await saveExport(broken.api, { rootId: "ROOT", tripId: TRIP, tripName: "Sri Lanka", kind: "backup", content: "{}" });
  assert.notEqual(three.id, one.id);
  assert.deepEqual(broken.files.find((f) => f.id === one.id)!.appProperties, { nlTrip: TRIP }, "old copy untagged, not deleted");
  const other = fakeDrive(d.files, { failUpdate: 500 });
  await assert.rejects(saveExport(other.api, { rootId: "ROOT", tripId: TRIP, tripName: "Sri Lanka", kind: "backup", content: "{}" }), DriveError);
});

test("exports: per-person folder status — shared or not, and how many files, in two calls", async () => {
  const d = fakeDrive([
    { id: "FH", name: "Harish", mimeType: FOLDER, parents: ["ROOT"], shared: true },
    { id: "FM", name: "Malavikaa", mimeType: FOLDER, parents: ["ROOT"], shared: false },
    { id: "x1", name: "eta.pdf", mimeType: "application/pdf", parents: ["FH"] },
    { id: "x2", name: "photo.jpg", mimeType: "image/jpeg", parents: ["FH"] },
    { id: "x3", name: "sub", mimeType: FOLDER, parents: ["FH"] },
    { id: "x4", name: "old.pdf", mimeType: "application/pdf", parents: ["FM"], trashed: true },
  ]);
  const s = await folderStatus(d.api, "ROOT", { H: "FH", M: "FM", G: "GONE" });
  assert.deepEqual(s, { H: { exists: true, shared: true, files: 2 }, M: { exists: true, shared: false, files: 0 }, G: { exists: false, shared: false, files: 0 } });
  assert.equal(d.calls.length, 2);
  assert.match(new URL(d.calls[1].url).searchParams.get("q")!, /^\('FH' in parents or 'FM' in parents or 'GONE' in parents\) and trashed = false and mimeType != /);
  assert.equal(fileUrl({ id: "a b", mimeType: "application/pdf" }), "https://drive.google.com/file/d/a%20b/view");
});
