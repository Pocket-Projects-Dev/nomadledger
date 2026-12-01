import { test } from "node:test";
import assert from "node:assert/strict";
import { parseQuickAdd } from "../lib/quick/parse.ts";
import { applyOps } from "../lib/sync/apply.ts";
import { WalletDataSchema } from "../lib/sync/schema.ts";

const ctx = {
  members: [{ id: "k", name: "Kaarthik", isOwner: true }, { id: "b", name: "Bala", isOwner: false }],
  wallets: [
    { id: "wk", name: "HDFC Regalia", holderMemberId: "k", currency: "INR" },
    { id: "wb", name: "Bala's Niyo", holderMemberId: "b", currency: "USD" },
  ],
  baseCurrency: "INR",
};
const q = (t: string) => { const r = parseQuickAdd(t, ctx); if (!r.ok) throw new Error(r.error); return r.draft; };

test("quick add knows cash, UPI and whose card", () => {
  assert.deepEqual([q("chai 40 cash").payMethod, q("chai 40 cash").walletId], ["cash", null]);
  assert.equal(q("auto 120 upi").payMethod, "upi");
  const mine = q("dinner 4000 card");
  assert.deepEqual([mine.walletId, mine.payerId, mine.payMethod], ["wk", "k", "card"]);
  const his = q("museum 25 card paid by bala");
  assert.deepEqual([his.walletId, his.payerId, his.currency], ["wb", "b", "USD"], "the payer's own card, in its currency");
  assert.equal(q("taxi 300").payMethod, null, "not said, not guessed");
});

test("cards accept only the last four digits", () => {
  const base = { tripId: "018f0000-0000-7000-8000-000000000001", name: "Card", holderMemberId: "018f0000-0000-7000-8000-0000000000a1", currency: "INR", kind: "credit" };
  assert.equal(WalletDataSchema.safeParse({ ...base, last4: "4417" }).success, true);
  assert.equal(WalletDataSchema.safeParse({ ...base, last4: "4111111111111111" }).success, false);
  assert.equal(WalletDataSchema.safeParse({ ...base, last4: "44a7" }).success, false);
  assert.equal(WalletDataSchema.safeParse({ ...base, kind: "amex" }).success, false);
});

test("a top-up on a credit card is refused with a plain reason", async () => {
  const W = "018f0000-0000-7000-8000-0000000000c1", K = "018f0000-0000-7000-8000-0000000000a1", B = "018f0000-0000-7000-8000-0000000000a2";
  const res = await applyOps([{ opId: "018f0000-0000-7000-8000-00000000d001", entity: "topup", entityId: "018f0000-0000-7000-8000-00000000e001", baseVersion: 0, deleted: false, clientTs: "x",
    data: { tripId: "018f0000-0000-7000-8000-000000000001", walletId: W, memberId: B, amount: "100", loadedAmount: null, localDate: "2026-12-01", note: null } }], {
    loadTrip: async () => ({ trip: { baseCurrency: "INR", memberIds: new Set([K, B]), wallets: new Map([[W, { holder: K, kind: "credit" }]]) }, error: null }),
    applyOp: async () => ({ data: { status: "applied", version: 1 }, error: null }),
  });
  assert.equal(res.results[0].status, "rejected");
  assert.match(res.results[0].error ?? "", /Credit cards aren't topped up/);
});

test("card forex fee: rate maths and GST", async () => {
  const { withFee, effectiveBps, feeLabel } = await import("../lib/fx/fee.ts");
  assert.equal(withFee("83.2", 413), "86.63616");
  assert.equal(withFee("83.2", 0), "83.2");
  assert.equal(effectiveBps("3.5", true), 413);
  assert.equal(effectiveBps("2", false), 200);
  assert.equal(effectiveBps("abc", false), null);
  assert.equal(effectiveBps("25", false), null);
  assert.deepEqual([feeLabel(413), feeLabel(350), feeLabel(200)], ["4.13%", "3.5%", "2%"]);
});
