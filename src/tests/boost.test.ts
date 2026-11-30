import { test } from "node:test";
import assert from "node:assert/strict";
import { parseQuickAdd, type QuickContext } from "../lib/quick/parse.ts";
import { isLikelyDuplicate, parseStatement } from "../lib/import/statement.ts";
import { itemsToShares } from "../lib/ledger/items.ts";
import { settleBoard } from "../lib/ledger/closeout.ts";

const ctx: QuickContext = {
  members: [{ id: "k", name: "Kaarthik", isOwner: true }, { id: "b", name: "Bala Kumar", isOwner: false }, { id: "c", name: "Chitra", isOwner: false }, { id: "d", name: "Dev", isOwner: false }],
  wallets: [{ id: "w", name: "Forex card", holderMemberId: "k", currency: "USD" }],
  baseCurrency: "INR",
};
const q = (t: string) => { const r = parseQuickAdd(t, ctx); if (!r.ok) throw new Error(r.error); return r.draft; };

test("quick add: the common one-liners", () => {
  const d = q("dinner 2400 all");
  assert.deepEqual([d.title, d.minor, d.currency, d.category, d.payerId, d.participantIds.length], ["Dinner", 240000n, "INR", "food", "k", 4]);
  const f = q("ferry $30 card");
  assert.deepEqual([f.title, f.minor, f.currency, f.walletId, f.payerId, f.category], ["Ferry", 3000n, "USD", "w", "k", "travel"]);
  const t = q("taxi 500 bala chitra paid by dev");
  assert.deepEqual([t.title, t.payerId, t.participantIds], ["Taxi", "d", ["b", "c"]]);
  const k = q("hotel 1.5k");
  assert.deepEqual([k.minor, k.category], [150000n, "stay"]);
  const c = q("beers 12.50 EUR bala paid");
  assert.deepEqual([c.currency, c.minor, c.payerId, c.title], ["EUR", 1250n, "b", "Beers"]);
  const card = q("scuba 80 card");
  assert.equal(card.currency, "USD", "card spends default to the card's currency");
  assert.equal(parseQuickAdd("dinner all", ctx).ok, false);
  assert.equal(parseQuickAdd("", ctx).ok, false);
});

test("statement import: common layouts, credits flagged", () => {
  const text = [
    "01/12/2026  GRAB*RIDE SINGAPORE        USD 12.50 DR",
    "02 Dec 2026, STARBUCKS #1234, 4.75, USD",
    "2026-12-03,Card load,500.00,USD,CR",
    "Dec 4 AMAZON PAY ECOM 1,234.00 INR",
    "Opening balance",
    "05-12-26 7-ELEVEN 3.20 120.80", // amount then running balance
  ].join("\n");
  const rows = parseStatement(text, { defaultCurrency: "USD", year: 2026 });
  assert.equal(rows.length, 5);
  assert.deepEqual(rows.map((r) => [r.date, r.amount, r.currency, r.credit]), [
    ["2026-12-01", "12.50", "USD", false],
    ["2026-12-02", "4.75", "USD", false],
    ["2026-12-03", "500.00", "USD", true],
    ["2026-12-04", "1234.00", "INR", false],
    ["2026-12-05", "3.20", "USD", false],
  ]);
  assert.match(rows[0].description, /^Grab\*Ride Singapore$/);
  assert.equal(isLikelyDuplicate(rows[0], [{ localDate: "2026-12-02", originalAmount: "1250", originalCurrency: "USD" }]), true);
  assert.equal(isLikelyDuplicate(rows[0], [{ localDate: "2026-12-04", originalAmount: "1250", originalCurrency: "USD" }]), false);
});

test("bill by items: shares follow what each person had, extras in proportion, total exact", () => {
  const r = itemsToShares([
    { name: "Pizza", minor: 60000n, memberIds: ["a", "b"] },
    { name: "Beer", minor: 40000n, memberIds: ["b"] },
    { name: "Salad", minor: 10001n, memberIds: ["a", "b", "c"] },
  ], 11000n);
  const sum = Object.values(r.shares).reduce((s, v) => s + v, 0n);
  assert.equal(r.total, 121001n);
  assert.equal(sum, r.total);
  assert.ok(r.shares.b > r.shares.a && r.shares.a > r.shares.c);
  assert.deepEqual(itemsToShares([], 500n), { total: 0n, shares: {} });
});

test("settle board: claimed vs unpaid, nudges after 3 days then a week", () => {
  const now = Date.parse("2026-12-10T10:00:00Z");
  const transfers = [{ from: "b", to: "k", amount: 100n }, { from: "c", to: "k", amount: 50n }];
  const claims = [{ id: "x", tripId: "t", fromMemberId: "c", toMemberId: "k", amount: "50", method: "upi" as const, note: null, status: "pending" as const, settlementId: null, version: 1, createdAt: "", updatedAt: "" }];
  const rows = settleBoard(transfers, claims, "2026-12-06T10:00:00Z", now, {});
  assert.deepEqual(rows.map((r) => [r.from, r.status, r.nudge]), [["b", "unpaid", true], ["c", "claimed", false]]);
  assert.equal(settleBoard(transfers, [], "2026-12-06T10:00:00Z", now, { b: "2026-12-09T10:00:00Z" })[0].nudge, false);
  assert.equal(settleBoard(transfers, [], "2026-12-09T10:00:00Z", now, {})[0].nudge, false);
});
