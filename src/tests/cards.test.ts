import { test } from "node:test";
import assert from "node:assert/strict";
import { topupTransfers, walletState } from "../lib/ledger/wallets.ts";
import { summarise } from "../lib/ledger/summary.ts";
import { computeExpense } from "../lib/sync/compute.ts";
import { applyOps, type ApplyDeps } from "../lib/sync/apply.ts";
import { tripCsv } from "../lib/export/csv.ts";
import type { LocalExpense, LocalMember, LocalTopup, LocalTrip, LocalWallet } from "../lib/local/types.ts";

const K = "018f0000-0000-7000-8000-0000000000a1"; // holds the card
const B = "018f0000-0000-7000-8000-0000000000a2";
const C = "018f0000-0000-7000-8000-0000000000a3";
const T = "018f0000-0000-7000-8000-000000000001";
const W = "018f0000-0000-7000-8000-0000000000c1";

const trip: LocalTrip = { id: T, name: "Bali", emoji: "🌴", baseCurrency: "INR", startDate: null, endDate: null, simplifyDebts: true, shareToken: null, budget: null, version: 1, deleted: false, updatedAt: "" };
const member = (id: string, name: string, isOwner = false): LocalMember => ({ id, tripId: T, displayName: name, upiId: null, isOwner, version: 1, deleted: false, updatedAt: "" });
const members = [member(K, "Kaarthik", true), member(B, "Bala"), member(C, "Chitra")];
const wallet: LocalWallet = { id: W, tripId: T, name: "Forex card", holderMemberId: K, currency: "USD", version: 1, deleted: false, createdAt: "", updatedAt: "" };
const topup = (id: string, who: string, inr: string, usd: string | null, deleted = false): LocalTopup => ({
  id, tripId: T, walletId: W, memberId: who, amount: inr, loadedAmount: usd, localDate: "2026-12-01", note: null, version: 1, deleted, createdAt: "", updatedAt: "",
});
function expense(id: string, amount: string, currency: string, rate: string, payer: string, walletId: string | null): LocalExpense {
  const split = { type: "equal" as const, members: [K, B, C] };
  const c = computeExpense({ originalAmount: amount, originalCurrency: currency, baseCurrency: "INR", fxRate: rate, payerMemberId: payer, split });
  return { id, tripId: T, title: id, category: "food", localDate: "2026-12-02", originalAmount: amount, originalCurrency: currency, fxRate: rate,
    fxRateDate: null, fxMethod: currency === "INR" ? "same" : "manual", fxRefRate: null, walletId, baseAmount: c.baseAmount, payerMemberId: payer,
    split, shares: c.shares, notes: null, version: 1, deleted: false, createdAt: "", updatedAt: "" };
}

// Everyone loads ₹8,400 ($100). $150 spent on the card at the load rate; Bala pays ₹3,000 dinner himself.
const topups = [topup("t1", B, "840000", "10000"), topup("t2", C, "840000", "10000"), topup("t3", K, "840000", "10000"), topup("t4", C, "999900", null, true)];
const expenses = [expense("ferry", "15000", "USD", "84", K, W), expense("dinner", "300000", "INR", "1", B, null)];

test("friends' top-ups count as money given to the holder; the holder's own moves nothing", () => {
  assert.deepEqual(topupTransfers(topups, [wallet]), [
    { fromId: B, toId: K, amount: 840000n },
    { fromId: C, toId: K, amount: 840000n },
  ]);
});

test("balances with a pooled card add up and match the story", () => {
  const s = summarise(trip, members, expenses, [], topupTransfers(topups, [wallet]));
  assert.equal(s.balances[B], 620000n); // +8,400 top-up − 4,200 card share + 3,000 dinner − 1,000 own share
  assert.equal(s.balances[C], 320000n);
  assert.equal(s.balances[K], -940000n); // holds the leftover on the card, so owes it back
  assert.equal(Object.values(s.balances).reduce((a, b) => a + b, 0n), 0n);
  assert.deepEqual(s.transfers.map((t) => [t.from, t.to, t.amount]), [[K, B, 620000n], [K, C, 320000n]]);
});

test("card state: what's left, load rate, who put in what", () => {
  const st = walletState(wallet, topups, expenses, "INR");
  assert.equal(st.toppedUp, 2520000n);
  assert.equal(st.spent, 1260000n);
  assert.equal(st.left, 1260000n);
  assert.equal(st.cardRate, "84");
  assert.equal(st.leftInCard, 15000n); // $150.00
  assert.equal(st.spendCount, 1);
  assert.deepEqual(st.byMember.map((p) => p.amount), [840000n, 840000n, 840000n]);
});

test("server computes top-up ledger lines from the card it knows, not from the phone", async () => {
  const sent: Array<{ entity: unknown; entries: Array<{ memberId: string; amount: string }> }> = [];
  const deps: ApplyDeps = {
    loadTrip: async () => ({ trip: { baseCurrency: "INR", memberIds: new Set([K, B, C]), wallets: new Map([[W, { holder: K }]]) }, error: null }),
    applyOp: async (op, entries) => { sent.push({ entity: op.entity, entries }); return { data: { status: "applied", version: 1 }, error: null }; },
  };
  const op = (n: number, who: string, walletId = W) => ({ opId: `018f0000-0000-7000-8000-00000000d00${n}`, entity: "topup", entityId: `018f0000-0000-7000-8000-00000000e00${n}`,
    baseVersion: 0, deleted: false, clientTs: "x", data: { tripId: T, walletId, memberId: who, amount: "500000", loadedAmount: null, localDate: "2026-12-01", note: null } });
  const res = await applyOps([op(1, B), op(2, K), op(3, B, "018f0000-0000-7000-8000-0000000000c9")], deps);
  assert.deepEqual(res.results.map((r) => r.status), ["applied", "applied", "retry"]);
  assert.deepEqual(sent[0].entries, [{ memberId: B, amount: "500000" }, { memberId: K, amount: "-500000" }]);
  assert.deepEqual(sent[1].entries, []);
});

test("a card spend must be paid by the card's holder", async () => {
  const deps: ApplyDeps = {
    loadTrip: async () => ({ trip: { baseCurrency: "INR", memberIds: new Set([K, B, C]), wallets: new Map([[W, { holder: K }]]) }, error: null }),
    applyOp: async () => ({ data: { status: "applied", version: 1 }, error: null }),
  };
  const e = expense("x", "1000", "INR", "1", B, W);
  const res = await applyOps([{ opId: "018f0000-0000-7000-8000-00000000f001", entity: "expense", entityId: "018f0000-0000-7000-8000-00000000f002", baseVersion: 0, deleted: false, clientTs: "x",
    data: { tripId: T, title: "x", category: "food", localDate: "2026-12-02", originalAmount: "1000", originalCurrency: "INR", fxRate: "1", fxRateDate: null, fxMethod: "same",
      walletId: W, payerMemberId: B, split: e.split, notes: null } }], deps);
  assert.equal(res.results[0].status, "rejected");
});

test("export lists card top-ups and names the card as payer", () => {
  const s = summarise(trip, members, expenses, [], topupTransfers(topups, [wallet]));
  const csv = tripCsv({ trip, members, expenses, settlements: [], wallets: [wallet], topups, summary: s, categoryLabel: (c) => c });
  assert.match(csv, /2026-12-02,ferry,food,Forex card,150\.00,USD,84,12600\.00/);
  assert.match(csv, /Card top-ups/);
  assert.match(csv, /2026-12-01,Forex card,Bala,8400\.00,100\.00 USD,/);
  assert.doesNotMatch(csv, /9999\.00/, "deleted top-ups are left out");
});
