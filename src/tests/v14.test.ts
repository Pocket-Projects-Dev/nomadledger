import { test } from "node:test";
import assert from "node:assert/strict";
import { daySummaries, daysFromJson, daysToJson, percent, pickCheckin } from "../lib/checkin.ts";
import { recap, recapFromJson, recapToJson, tripDays } from "../lib/recap.ts";
import { addressForTranslation, hostPhone, prettyPhone, stayAddress, stayMapsHref } from "../lib/plan/driver.ts";
import { applyVote, cleanVotes, sortByVotes, votersLabel } from "../lib/plan/votes.ts";
import { amountInputText, dateOf, parseReceipt } from "../lib/scan/receipt.ts";
import { classifyPages, etaDob, etaName, matchMember, matchStay, membersIn, pageType, targetFor, ticketName, titleFor } from "../lib/docs/classify.ts";

/* ---------------------------------------------------------------- F7 daily check-in */
const ex = (localDate: string, baseAmount: number, category: string, title = category, deleted = false) => ({ localDate, baseAmount: String(baseAmount), category, title, deleted });
const DAY = [
  ex("2026-12-13", 480000, "food", "Dinner"), ex("2026-12-13", 200000, "travel", "Tuk tuk"), ex("2026-12-13", 220000, "food", "Lunch"),
  ex("2026-12-13", 520000, "stay", "Extra bed"), ex("2026-12-13", 999999, "food", "Deleted one", true),
  ex("2026-12-12", 100000, "food", "Snacks"), ex("bad-date", 5, "food"),
];

test("check-in: today after 6 pm, yesterday before noon, nothing in the afternoon", () => {
  const days = daySummaries(DAY);
  const t = pickCheckin(days, "2026-12-13", 19)!;
  assert.equal(t.which, "today");
  assert.equal(t.total, 1420000n, "₹14,200, the deleted one left out");
  assert.equal(t.count, 4);
  assert.deepEqual(t.top, { category: "food", pct: 49 }, "7,000 of 14,200 = 49.3%");
  assert.deepEqual(t.biggest, { title: "Extra bed", amount: 520000n });
  const y = pickCheckin(days, "2026-12-14", 9)!;
  assert.equal(y.which, "yesterday");
  assert.equal(y.date, "2026-12-13");
  assert.equal(pickCheckin(days, "2026-12-13", 12), null, "noon to 6 pm: no card");
  assert.equal(pickCheckin(days, "2026-12-13", 17), null);
  assert.equal(pickCheckin(days, "2026-12-13", 18)?.which, "today", "6 pm exactly shows");
  assert.equal(pickCheckin(days, "2026-12-15", 20), null, "a day with no spending: no card");
  assert.equal(pickCheckin(days, "2027-01-01", 8), null, "yesterday across a year boundary, nothing spent");
  assert.equal(pickCheckin(daySummaries([ex("2026-12-31", 100, "food")]), "2027-01-01", 8)?.date, "2026-12-31");
});

test("check-in: rounding, ties and the JSON round trip for friends' pages", () => {
  assert.equal(percent(1n, 3n), 33);
  assert.equal(percent(2n, 3n), 67);
  assert.equal(percent(1n, 2n), 50);
  assert.equal(percent(5n, 0n), 0);
  const tie = daySummaries([ex("2026-12-13", 100, "travel"), ex("2026-12-13", 100, "food")]);
  assert.equal(pickCheckin(tie, "2026-12-13", 20)!.top!.category, "food", "a tie picks the same one every time");
  const days = daySummaries(DAY);
  assert.deepEqual(daysFromJson(JSON.parse(JSON.stringify(daysToJson(days)))), days);
});

/* ---------------------------------------------------------------- F5 recap */
test("recap: totals, per person, days, biggest, top category, who paid most, places and packing", () => {
  const members = [{ id: "k", displayName: "Kaarthik" }, { id: "h", displayName: "Harish" }, { id: "d", displayName: "Divya" }, { id: "x", displayName: "Gone", deleted: true }];
  const expenses = [
    { localDate: "2026-12-12", baseAmount: "300000", category: "food", title: "Dinner", payerMemberId: "k" },
    { localDate: "2026-12-13", baseAmount: "600000", category: "stay", title: "Villa", payerMemberId: "h" },
    { localDate: "2026-12-14", baseAmount: "100000", category: "food", title: "Tea", payerMemberId: "k" },
    { localDate: "2026-12-14", baseAmount: "900000", category: "food", title: "Deleted", payerMemberId: "d", deleted: true },
  ];
  const items = [
    { id: "p1", kind: "place", scope: null, assigneeIds: [] }, { id: "p2", kind: "place", scope: null, assigneeIds: [] },
    { id: "p3", kind: "place", scope: null, assigneeIds: [], deleted: true },
    { id: "k1", kind: "pack", scope: "each" as const, assigneeIds: [] },
    { id: "k2", kind: "pack", scope: "shared" as const, assigneeIds: [] },
    { id: "k3", kind: "pack", scope: "some" as const, assigneeIds: ["h", "k"] },
  ];
  const checks = [
    { itemId: "p1", memberId: "d", checked: true }, { itemId: "p2", memberId: "d", checked: false },
    { itemId: "k1", memberId: "k", checked: true }, { itemId: "k1", memberId: "h", checked: true },
    { itemId: "k2", memberId: "d", checked: true }, { itemId: "k3", memberId: "h", checked: true },
  ];
  const r = recap({ startDate: "2026-12-12", endDate: "2026-12-18" }, members, expenses, items, checks, "2026-12-14");
  assert.equal(r.total, 1000000n);
  assert.equal(r.people, 3);
  assert.equal(r.perPerson, 333333n);
  assert.equal(r.days, 3, "trip still going: 12–14 Dec so far");
  assert.equal(r.perDay, 333333n);
  assert.deepEqual(r.biggest, { title: "Villa", amount: 600000n, date: "2026-12-13" });
  assert.deepEqual(r.topCategory, { category: "stay", amount: 600000n, pct: 60 });
  assert.deepEqual(r.topPayer, { memberId: "h", name: "Harish", amount: 600000n });
  assert.deepEqual(r.places, { done: 1, total: 2 });
  assert.deepEqual(r.packing, { done: 4, total: 6 }, "each: 2 of 3 · shared: 1 of 1 · some: 1 of 2");
  assert.equal(recap({ startDate: "2026-12-12", endDate: "2026-12-18" }, members, expenses, items, checks).days, 7, "after the trip: all 7 days");
  assert.deepEqual(recapFromJson(JSON.parse(JSON.stringify(recapToJson(r)))), r);
  const empty = recap({}, members, []);
  assert.equal(empty.total, 0n);
  assert.equal(empty.days, 0);
  assert.equal(empty.biggest, null);
  assert.equal(empty.topCategory, null);
});

test("recap: days without trip dates use the spending dates", () => {
  assert.equal(tripDays({}, ["2026-12-14", "2026-12-12"]), 3);
  assert.equal(tripDays({ startDate: "2026-12-12" }, ["2026-12-12"]), 1);
  assert.equal(tripDays({ startDate: "2026-12-12", endDate: "2026-12-18" }, ["2026-12-10"], "2026-12-13"), 4, "spent before the trip starts: counted");
  assert.equal(tripDays({}, []), 0);
});

/* ---------------------------------------------------------------- F3 driver card */
const SEED = "E.D. Dabare Mawatha, Colombo 00500\nAirbnb · check-in 2:00 PM Sat 12 Dec · check-out 11:00 AM Mon 14 Dec\nHost: Nishendri · +94 77 981 1064\nConfirmation: HMKQZSD8CS";
const FLUTE = "Talpe 80615 (exact spot on the map)\nAirbnb · check-in 2:00 PM Mon 14 Dec\nHost: Tharanga · +94 77 377 2732\nConfirmation: HMC92CHX9H · 11 guests";
const MAMMA = "Kolaniya Road, Mirissa 81740\nAirbnb · check-in 2:00 PM Wed 16 Dec\nHost: Ingrid · +94 77 073 2287\nRooms and confirmations:\n#2 sea view, 2 guests · HM9ZRXJ555";

test("driver card: address, what gets translated, the host's number, the map", () => {
  assert.equal(stayAddress(SEED), "E.D. Dabare Mawatha, Colombo 00500");
  assert.equal(stayAddress("Airbnb · check-in 2:00 PM\nHost: x"), null, "no address line");
  assert.equal(stayAddress(null), null);
  assert.equal(addressForTranslation(stayAddress(FLUTE)), "Talpe 80615", "bracketed notes aren't translated");
  assert.equal(addressForTranslation("  Kolaniya  Road , Mirissa "), "Kolaniya Road, Mirissa");
  assert.equal(addressForTranslation("(only a note)"), null);
  assert.equal(hostPhone(SEED), "+94779811064");
  assert.equal(hostPhone(MAMMA), "+94770732287", "the host line, not a confirmation code");
  assert.equal(hostPhone("Call +94 11 242 1052 for help"), "+94112421052", "no Host line: first number");
  assert.equal(prettyPhone("+94779811064"), "+94 77 981 1064");
  assert.equal(prettyPhone("+911234"), "+911234");
  assert.equal(stayMapsHref({ title: "Seed Home", lat: 6.89, lng: 79.88 }, null), "https://www.google.com/maps/search/?api=1&query=6.89%2C79.88");
  assert.match(stayMapsHref({ title: "Seed Home" }, "Colombo 00500"), /query=Seed%20Home%2C%20Colombo%2000500$/);
});

/* ---------------------------------------------------------------- F6 votes */
test("votes: most votes first, plan order breaks ties, labels and quick local changes", () => {
  const ideas = [{ id: "a", position: 1 }, { id: "b", position: 2 }, { id: "c", position: 3 }];
  assert.deepEqual(sortByVotes(ideas, { c: ["x", "y"], b: ["x"] }).map((i) => i.id), ["c", "b", "a"]);
  assert.deepEqual(sortByVotes(ideas, { c: ["x"], a: ["y"] }).map((i) => i.id), ["a", "c", "b"]);
  const n = (id: string) => ({ k: "You", h: "Harish", d: "Divya", m: "Malavikaa", s: "Shree" })[id] ?? "?";
  assert.equal(votersLabel(["k"], n), "You");
  assert.equal(votersLabel(["k", "h"], n), "You and Harish");
  assert.equal(votersLabel(["k", "h", "d"], n), "You, Harish and Divya");
  assert.equal(votersLabel(["k", "h", "d", "m", "s"], n), "You, Harish, Divya and 2 more");
  assert.deepEqual(applyVote({ a: ["h"] }, "a", "k", true), { a: ["h", "k"] });
  assert.deepEqual(applyVote({ a: ["h", "k"] }, "a", "k", false), { a: ["h"] });
  assert.deepEqual(applyVote({ a: ["k"] }, "a", "k", true), { a: ["k"] }, "no double vote");
  assert.deepEqual(cleanVotes({ a: ["x", 3], b: "no" }), { a: ["x"] });
  assert.deepEqual(cleanVotes(null), {});
});

/* ---------------------------------------------------------------- F4 receipts */
const SL_RECEIPT = `MINISTRY OF CRAB
Old Dutch Hospital, Colombo 01
Tel: 011 234 2722
Date: 13/12/2026 Time: 21:14
Table 12 Guests 6
Garlic Chilli Crab 1 12,500.00
Pepper Crab 1 12,500.00
Rice 3 3,750.00
Sub Total 28,750.00
Service Charge 10% 2,875.00
VAT 18% 5,692.50
GRAND TOTAL LKR 37,317.50
Cash 40,000.00
Balance 2,682.50
Thank you, come again`;

const IN_BILL = `TAX INVOICE
HOTEL SARAVANA BHAVAN
T. Nagar, Chennai
GSTIN: 33AAACH1234A1Z5
Bill No: 4521 Date: 08-12-2026 13:05
Idli 2 120.00
Dosa 3 450.00
Total Qty: 7
Sub Total 1,180.00
CGST 2.5% 29.50
SGST 2.5% 29.50
Net Amount 1,239.00
Card No: XXXX XXXX XXXX 4417`;

// Columns read apart: labels first, numbers after (how Vision often reads a two-column bill).
const COLUMNS = `CAFE CHILL
Galle Fort
14.12.2026
Sub Total
Service
TOTAL
Rs.
2,400.00
240.00
2,640.00`;

const GPAY = `11:42
To RAVI KUMAR
₹1,250
Completed
9 Dec 2026, 11:41 am
UPI transaction ID
634512345678
To: Ravi Kumar
ravikumar@okaxis
From: KAARTHIK (HDFC Bank)
XXXXXX1234`;

const PHONEPE = `Transaction Successful
08:15 pm on 13 Dec 2026
Paid to
SWIGGY
₹
450
Transfer Details
Transaction ID
T2612132015123456789
Debited from
XXXXXX1234
₹450
UTR: 634598765432`;

const PAYTM = `Paid Successfully to
Zomato Ltd
₹ 640
14 Dec 2026, 08:15 PM
UPI Ref No: 634512399999
From: HDFC Bank - 4417`;

test("receipts: Sri Lankan bill, the grand total, not the cash handed over", () => {
  const r = parseReceipt(SL_RECEIPT, "INR");
  assert.equal(r.amount, "37317.50");
  assert.equal(r.how, "keyword");
  assert.equal(r.currency, "LKR");
  assert.equal(r.title, "Ministry Of Crab");
  assert.equal(r.date, "2026-12-13");
  assert.equal(amountInputText(r.amount!), "37317.5");
  assert.equal(amountInputText("1250.00"), "1250");
});

test("receipts: Indian bill, net amount, masked card number ignored", () => {
  const r = parseReceipt(IN_BILL, "LKR");
  assert.equal(r.amount, "1239.00");
  assert.equal(r.currency, "LKR", "no ₹ or INR on it: the hint wins");
  assert.equal(r.title, "Hotel Saravana Bhavan");
  assert.equal(r.date, "2026-12-08");
});

test("receipts: columns read apart, Rs means the trip's currency", () => {
  const r = parseReceipt(COLUMNS, "LKR");
  assert.equal(r.amount, "2640.00", "third label, third number");
  assert.equal(r.currency, "LKR");
  assert.equal(r.title, "Cafe Chill");
  assert.equal(r.date, "2026-12-14");
});

test("receipts: GPay, PhonePe and Paytm screenshots", () => {
  const g = parseReceipt(GPAY, "LKR");
  assert.deepEqual([g.amount, g.currency, g.title, g.date, g.how], ["1250.00", "INR", "Ravi Kumar", "2026-12-09", "currency"]);
  const p = parseReceipt(PHONEPE, "LKR");
  assert.deepEqual([p.amount, p.currency, p.title, p.date], ["450.00", "INR", "Swiggy", "2026-12-13"]);
  const t = parseReceipt(PAYTM, "LKR");
  assert.deepEqual([t.amount, t.currency, t.title, t.date], ["640.00", "INR", "Zomato Ltd", "2026-12-14"]);
});

test("receipts: nothing readable, US dollars, dates in several forms", () => {
  const none = parseReceipt("blurry\nphoto", "LKR");
  assert.equal(none.amount, null);
  assert.equal(none.currency, "LKR");
  assert.equal(parseReceipt("AIRPORT DUTY FREE\nTOTAL USD 45.99", "LKR").currency, "USD");
  assert.equal(parseReceipt("AIRPORT DUTY FREE\nTOTAL USD 45.99", "LKR").amount, "45.99");
  assert.equal(dateOf("Dec 16, 2026"), "2026-12-16");
  assert.equal(dateOf("16-Dec-26"), "2026-12-16");
  assert.equal(dateOf("2026-12-16 10:00"), "2026-12-16");
  assert.equal(dateOf("31/02/2026"), null, "not a real date");
  assert.equal(dateOf("no date here"), null);
});

/* ---------------------------------------------------------------- F2 documents */
const people = [
  { id: "k", displayName: "Kaarthik" }, { id: "h", displayName: "Harish" }, { id: "hv", displayName: "Hari Varshinii" },
  { id: "hs", displayName: "Harsha" }, { id: "m", displayName: "Malavikaa" }, { id: "d", displayName: "Divya" },
];
const stays = [
  { id: "seed", title: "Seed Home (5 bedrooms)", note: SEED },
  { id: "flute", title: "The Flute Mansion", note: FLUTE },
  { id: "mamma", title: "Mamma Mia Mirissa (5 rooms)", note: MAMMA },
];
const eta = (name: string, dob: string) => `Department of Immigration and Emigration\nETA APPROVAL NOTICE\nReference No: 123\nName: MR. ${name}\nDate Of Birth (DD/MM/YYYY): ${dob}\nNationality: India\nPassport No: Z1234567`;
const ticketPage = (name: string, n: number) => `ELECTRONIC TICKET RECEIPT\nPage ${n}\nPassenger: ${name} (ADT)\nBooking Reference: ABC123\nMAA CMB UL 122`;
const ticketCont = "Fare and baggage conditions\nNon-refundable";
const airbnb = (host: string, room: string) => `Your reservation is confirmed\nCheck-in Checkout\nWed, Dec 16 Fri, Dec 18\n${room}\nCall host: ${host}\nConfirmation code HMX`;
const acko = `ACKO General Insurance\nInternational Travel Insurance\nPolicy number ACKTR5694230\nInsured persons\nKAARTHIK S\nHARISH K\nHARI VARSHINII R\nHARSHA M\nMALAVIKAA V`;

test("documents: page types and names", () => {
  assert.equal(pageType(eta("KAARTHIK SUNDAR", "12/03/1998")), "eta");
  assert.equal(pageType("Acknowledgement of ETA\nName: X"), "eta");
  assert.equal(pageType(ticketPage("Sundar Kaarthik Mr", 1)), "ticket");
  assert.equal(pageType(airbnb("+94 77 073 2287", "#2")), "airbnb");
  assert.equal(pageType(acko), "acko");
  assert.equal(pageType("Fare and baggage conditions"), "unknown");
  assert.equal(etaName(eta("HARI VARSHINII R", "01/02/1999")), "HARI VARSHINII R");
  assert.equal(etaDob(eta("X", "29/02/2000")), "2000-02-29");
  assert.equal(etaDob(eta("X", "31/02/2000")), null);
  assert.equal(ticketName(ticketPage("Ramesh Harish Mr", 1)), "Ramesh Harish");
  assert.equal(ticketName(ticketPage("Venkat Malavikaa Ms", 1)), "Venkat Malavikaa");
});

test("documents: names only match whole words (Hari Varshinii is not Harish, Harsha is not Harish)", () => {
  assert.equal(matchMember("HARI VARSHINII R", people)?.id, "hv");
  assert.equal(matchMember("HARISH KUMAR", people)?.id, "h");
  assert.equal(matchMember("HARSHA M", people)?.id, "hs");
  assert.equal(matchMember("Sundar Kaarthik", people)?.id, "k", "surname first is fine");
  assert.equal(matchMember("DIVYA HARSHA", people), null, "two people match equally: left for the owner");
  assert.equal(matchMember("NOBODY HERE", people), null);
  assert.equal(matchMember(null, people), null);
  assert.equal(matchMember("HARI", [...people, { id: "hari", displayName: "Hari" }])?.id, "hari");
  assert.equal(matchMember("HARI VARSHINII", [...people, { id: "hari", displayName: "Hari" }])?.id, "hv", "the fuller name wins");
  assert.deepEqual(membersIn(acko, people).map((p) => p.id), ["k", "h", "hv", "hs", "m"]);
});

test("documents: Airbnb bookings find their stay by host phone, else by name", () => {
  assert.equal(matchStay(airbnb("+94 77 073 2287", "#2 sea view"), stays)?.id, "mamma");
  assert.equal(matchStay(airbnb("+94 77 377 2732", "x"), stays)?.id, "flute");
  assert.equal(matchStay("Check-in Checkout\nSeed Home in Colombo\nCall host: +94 11 000 0000", stays)?.id, "seed");
  assert.equal(matchStay("Check-in Checkout\nSomewhere else", stays), null);
});

test("documents: a dropped bundle splits into the right groups", () => {
  const pages = [
    eta("KAARTHIK SUNDAR", "12/03/1998"),
    eta("HARI VARSHINII R", "01/02/1999"),
    ticketPage("Ramesh Harish Mr", 1), ticketCont, ticketPage("Ramesh Harish Mr", 3), ticketCont, ticketCont,
    ticketPage("Mohan Harsha Mr", 1), ticketCont,
    airbnb("+94 77 073 2287", "#2"), airbnb("+94 77 073 2287", "#4"), airbnb("+94 77 073 2287", "#5"),
    airbnb("+94 77 981 1064", "Seed"),
    acko, "Schedule of benefits\nMedical expenses",
    "A menu card",
  ];
  const g = classifyPages(pages, people, stays);
  assert.deepEqual(g.map((x) => [x.type, x.pages.join(","), x.memberId ?? x.stayId ?? (x.memberIds.join("+") || null)]), [
    ["eta", "1", "k"],
    ["eta", "2", "hv"],
    ["ticket", "3,4,5,6,7", "h"],
    ["ticket", "8,9", "hs"],
    ["airbnb", "10,11,12", "mamma"],
    ["airbnb", "13", "seed"],
    ["acko", "14,15,16", "k+h+hv+hs+m"],
  ]);
  assert.equal(g[0].dob, "1998-03-12");
  assert.equal(g[1].dob, "1999-02-01");
  const lone = classifyPages(["A menu card", "page 2"], people, stays);
  assert.deepEqual(lone.map((x) => [x.type, x.pages.join(",")]), [["unknown", "1,2"]]);
});

test("documents: filing again replaces the same person's document, never a second copy", () => {
  const items = [
    { id: "e1", kind: "doc", title: "Sri Lanka ETA · Hari Varshinii", assigneeIds: ["hv"] },
    { id: "e2", kind: "doc", title: "Sri Lanka ETA · Kaarthik", assigneeIds: ["k"] },
    { id: "t1", kind: "doc", title: "Flight ticket · Harish", assigneeIds: ["h"] },
    { id: "a1", kind: "doc", title: "Acko policy (PDF)", assigneeIds: ["k", "h", "hv", "hs", "m"] },
    { id: "seed", kind: "stay", title: "Seed Home (5 bedrooms)", assigneeIds: [] },
    { id: "old", kind: "doc", title: "Sri Lanka ETA · Divya", assigneeIds: ["d"], deleted: true },
  ];
  const base = { pages: [1], name: null, memberIds: [] as string[], dob: null, stayId: null };
  assert.deepEqual(targetFor({ ...base, type: "eta", memberId: "hv" }, items, people), { mode: "replace", itemId: "e1", title: "Sri Lanka ETA · Hari Varshinii", assigneeIds: ["hv"] }, "title with the full name still matches");
  assert.deepEqual(targetFor({ ...base, type: "eta", memberId: "h" }, items, people), { mode: "create", title: "Sri Lanka ETA · Harish", assigneeIds: ["h"] });
  assert.deepEqual(targetFor({ ...base, type: "eta", memberId: "d" }, items, people), { mode: "create", title: "Sri Lanka ETA · Divya", assigneeIds: ["d"] }, "a removed one isn't reused");
  assert.equal(targetFor({ ...base, type: "ticket", memberId: "h" }, items, people).mode, "replace");
  assert.deepEqual(targetFor({ ...base, type: "acko", memberId: null, memberIds: ["k"] }, items, people), { mode: "replace", itemId: "a1", title: "Acko policy (PDF)", assigneeIds: ["k", "h", "hv", "hs", "m"] }, "keeps who can open it");
  assert.deepEqual(targetFor({ ...base, type: "acko", memberId: null, memberIds: ["k", "h"] }, [], people), { mode: "create", title: "Acko policy (PDF)", assigneeIds: ["k", "h"] });
  assert.deepEqual(targetFor({ ...base, type: "airbnb", memberId: null, stayId: "seed" }, items, people), { mode: "replace", itemId: "seed", title: "Seed Home (5 bedrooms)", assigneeIds: [] });
  assert.equal(targetFor({ ...base, type: "airbnb", memberId: null, stayId: null }, items, people).mode, "skip");
  assert.equal(targetFor({ ...base, type: "eta", memberId: null }, items, people).mode, "skip");
  assert.equal(targetFor({ ...base, type: "unknown", memberId: null }, items, people).mode, "skip");
  assert.equal(titleFor({ type: "ticket", memberId: "hv" }, people), "Flight ticket · Hari");
});

/* ---------------------------------------------------------------- friends' offline queue carries votes */
import { applyQueue, enqueue, readQueue, type Queued } from "../lib/plan/guestQueue.ts";
test("friends' queue: only the latest vote per idea is kept, and votes don't touch ticks or items", () => {
  let q: Queued[] = [];
  q = enqueue(q, { qid: "1", action: "vote", itemId: "a", vote: true });
  q = enqueue(q, { qid: "2", action: "check", itemId: "a", checked: true, group: true });
  q = enqueue(q, { qid: "3", action: "vote", itemId: "a", vote: false });
  q = enqueue(q, { qid: "4", action: "vote", itemId: "b", vote: true });
  assert.deepEqual(q.map((x) => x.qid), ["2", "3", "4"]);
  const store = { getItem: () => JSON.stringify([...q, { action: "bogus" }]) };
  assert.equal(readQueue(store, "k").length, 3, "votes survive a reload; unknown entries are dropped");
  const r = applyQueue([], [], q, "me", "t");
  assert.deepEqual(r.checks, [{ itemId: "a", memberId: "me", checked: true }]);
  assert.deepEqual(r.items, []);
});
