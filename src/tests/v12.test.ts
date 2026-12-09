import { test } from "node:test";
import assert from "node:assert/strict";
import { addDays, foldLine, googleCalendarLink, icsFile, icsFileName, icsText, stayEvent, stayTimes, stopEvent, tripEvents, type Stay, type Stop } from "../lib/plan/calendar.ts";
import { MAX_WAYPOINTS, areaRoute, nearestOrder } from "../lib/plan/routes.ts";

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
