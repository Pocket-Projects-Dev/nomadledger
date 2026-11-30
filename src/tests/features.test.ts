import { test } from "node:test";
import assert from "node:assert/strict";
import { budgetState, byCategory, byDay, fxCost, perPerson } from "../lib/ledger/insights.ts";
import { cell, tripCsv } from "../lib/export/csv.ts";
import { groupSummaryText, guestLink, reminderText } from "../lib/share/messages.ts";
import { describeExpenseChange } from "../lib/ledger/history.ts";
import { summarise } from "../lib/ledger/summary.ts";
import { computeExpense } from "../lib/sync/compute.ts";
import type { LocalExpense, LocalMember, LocalTrip } from "../lib/local/types.ts";

const A = "a0000000-0000-7000-8000-000000000001";
const B = "a0000000-0000-7000-8000-000000000002";
const C = "a0000000-0000-7000-8000-000000000003";

const trip = (over: Partial<LocalTrip> = {}): LocalTrip => ({
  id: "t1", name: "Bali", emoji: "🌴", baseCurrency: "INR", startDate: "2026-12-01", endDate: "2026-12-10",
  simplifyDebts: true, shareToken: "tok", budget: null, version: 1, deleted: false, updatedAt: "", ...over,
});
const member = (id: string, name: string, isOwner = false): LocalMember => ({
  id, tripId: "t1", displayName: name, upiId: null, isOwner, version: 1, deleted: false, updatedAt: "",
});
let n = 0;
function expense(amount: string, currency: string, payer: string, date: string, extra: Partial<LocalExpense> = {}): LocalExpense {
  const fxRate = extra.fxRate ?? "1";
  const split = extra.split ?? { type: "equal" as const, members: [A, B, C] };
  const c = computeExpense({ originalAmount: amount, originalCurrency: currency, baseCurrency: "INR", fxRate, payerMemberId: payer, split });
  n++;
  return {
    id: `e${n}`, tripId: "t1", title: `E${n}`, category: "food", localDate: date, originalAmount: amount, originalCurrency: currency,
    fxRate, fxRateDate: null, fxMethod: currency === "INR" ? "same" : "manual", fxRefRate: null, baseAmount: c.baseAmount,
    payerMemberId: payer, split, shares: c.shares, notes: null, version: 1, deleted: false, createdAt: `2026-12-0${n % 9}T00:00:00Z`,
    updatedAt: "", ...extra,
  };
}

test("categories are totalled and sorted biggest first; deleted expenses don't count", () => {
  const rows = [
    expense("30000", "INR", A, "2026-12-01", { category: "stay" }),
    expense("90000", "INR", A, "2026-12-01", { category: "food" }),
    expense("99999", "INR", A, "2026-12-01", { category: "stay", deleted: true }),
  ];
  assert.deepEqual(byCategory(rows).map((r) => [r.category, r.amount]), [["food", 90000n], ["stay", 30000n]]);
});

test("daily spend fills quiet days with zero", () => {
  const rows = [expense("100", "INR", A, "2026-12-01"), expense("300", "INR", A, "2026-12-03")];
  assert.deepEqual(byDay(rows).map((d) => [d.date, d.amount]), [["2026-12-01", 100n], ["2026-12-02", 0n], ["2026-12-03", 300n]]);
});

test("per person: paid vs own share always nets to their balance", () => {
  const rows = [expense("90000", "INR", A, "2026-12-01"), expense("30000", "INR", B, "2026-12-02")];
  const members = [member(A, "Asha", true), member(B, "Bala"), member(C, "Chitra")];
  const pp = perPerson(members, rows);
  const s = summarise(trip(), members, rows, []);
  for (const p of pp) assert.equal(p.paid - p.consumed, s.balances[p.memberId]);
  assert.equal(pp.reduce((x, p) => x + p.consumed, 0n), 120000n);
});

test("budget: allowance per remaining day and status", () => {
  const t = trip({ budget: "10000000" }); // ₹1,00,000 over 10 days
  const rows = [expense("6000000", "INR", A, "2026-12-01")];
  const b = budgetState(t, rows, "2026-12-05")!;
  assert.equal(b.left, 4000000n);
  assert.equal(b.daysLeft, 6); // 5th to 10th inclusive
  assert.equal(b.perDayLeft, 666666n);
  assert.equal(b.dailyAverage, 1200000n); // 60k over 5 days
  assert.equal(b.status, "tight"); // on pace for 1.2 lakh
  assert.equal(budgetState(trip(), rows, "2026-12-05"), null, "no budget, no card");
  const over = budgetState(t, [expense("10000001", "INR", A, "2026-12-01")], "2026-12-02")!;
  assert.equal(over.status, "over");
  assert.ok(over.left < 0n);
});

test("budget before the trip starts counts every day as left", () => {
  const b = budgetState(trip({ budget: "1000000" }), [], "2026-11-20")!;
  assert.equal(b.daysLeft, 10);
  assert.equal(b.perDayLeft, 100000n);
});

test("hidden FX cost: card charge vs mid-market reference", () => {
  // $100 at a charged rate of 85.20 vs a reference of 83.20 → ₹200 lost, 2.40% markup
  const e = expense("10000", "USD", A, "2026-12-01", { fxRate: "85.2", fxRefRate: "83.2" });
  const daily = expense("5000", "USD", A, "2026-12-01", { fxRate: "83.2", fxMethod: "daily" });
  const r = fxCost([e, daily], "INR");
  assert.equal(r.total, 20000n);
  assert.equal(r.items[0].markupPct, 2.4);
  assert.equal(r.foreignCount, 2);
});

test("CSV: shares per person, totals, payments, balances; formulas are defused", () => {
  const members = [member(A, "Asha", true), member(B, "Bala"), member(C, "=HYPERLINK(evil)")];
  const rows = [expense("100000", "INR", A, "2026-12-01", { title: 'Dinner, "the good one"' })];
  const settlements = [{ id: "s1", tripId: "t1", fromMemberId: B, toMemberId: A, amount: "33333", method: "upi" as const, note: null, localDate: "2026-12-02", version: 1, deleted: false, createdAt: "", updatedAt: "" }];
  const csv = tripCsv({ trip: trip(), members, expenses: rows, settlements, summary: summarise(trip(), members, rows, settlements), categoryLabel: (c) => c });
  assert.ok(csv.startsWith("\uFEFF"));
  assert.match(csv, /"Dinner, ""the good one"""/);
  assert.match(csv, /'=HYPERLINK\(evil\)'s share/);
  assert.match(csv, /Total,,,,,,1000\.00/);
  assert.match(csv, /Bala,Asha,333\.33,UPI/);
  assert.match(csv, /Asha,333\.33,is owed/);
  assert.match(csv, /,-333\.33,owes/);
  assert.equal(cell("-12.50"), "-12.50", "negative numbers stay numbers");
  assert.equal(cell("@cmd"), "'@cmd");
});

test("reminders name the person, the amount and their personal link", () => {
  const members = [member(A, "Asha", true), member(B, "Bala Kumar")];
  const link = guestLink("https://nomadledger.in", "tok", B);
  assert.equal(link, "https://nomadledger.in/g/tok?p=" + B);
  const text = reminderText({ trip: trip(), member: members[1], owes: [{ from: B, to: A, amount: 245000n }], nameOf: (id) => members.find((m) => m.id === id)!.displayName, link });
  assert.match(text, /^Hi Bala!/);
  assert.match(text, /You owe Asha ₹2,450\.00\./);
  assert.ok(text.includes(link));
  const group = groupSummaryText({ trip: trip(), transfers: [], totalSpent: 0n, nameOf: () => "", link: null });
  assert.match(group, /Everyone is square/);
});

test("history describes what changed in plain words", () => {
  const nameOf = (id: string) => (id === A ? "Asha" : id === B ? "Bala" : "Chitra");
  const v1 = { title: "Dinner", original_amount: 100000, original_currency: "INR", local_date: "2026-12-01", payer_member_id: A, split: { type: "equal", members: [A, B] }, category: "food", notes: null, deleted: false, fx_rate: 1, fx_method: "same" };
  const v2 = { ...v1, original_amount: 120000, payer_member_id: B, split: { type: "equal", members: [A, B, C] } };
  const changes = describeExpenseChange(v1, v2, nameOf);
  assert.deepEqual(changes, ["Amount: ₹1,000.00 → ₹1,200.00", "Paid by: Asha → Bala", "Split equally, added Chitra"]);
  assert.deepEqual(describeExpenseChange(v2, { ...v2, deleted: true }, nameOf), ["Deleted"]);
  assert.deepEqual(describeExpenseChange(null, v1, nameOf), ["Added: Dinner, ₹1,000.00"]);
});
