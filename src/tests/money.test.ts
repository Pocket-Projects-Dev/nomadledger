import { test } from "node:test";
import assert from "node:assert/strict";
import { convertMinor, formatMoney, parseAmount, toDecimalString, normaliseRate } from "../lib/money/money.ts";
import { exponentOf, EXPONENT_OVERRIDES } from "../lib/money/currencies.ts";

test("exponents follow ISO 4217", () => {
  assert.equal(exponentOf("INR"), 2);
  assert.equal(exponentOf("usd"), 2);
  assert.equal(exponentOf("JPY"), 0);
  assert.equal(exponentOf("KWD"), 3);
  assert.equal(exponentOf("CLF"), 4);
  for (const [code, exp] of Object.entries(EXPONENT_OVERRIDES)) {
    assert.ok([0, 3, 4].includes(exp), `${code} has an unexpected exponent`);
  }
});

test("parseAmount handles what people type", () => {
  assert.equal(parseAmount("1,250.50", "INR"), 125050n);
  assert.equal(parseAmount("1250", "INR"), 125000n);
  assert.equal(parseAmount(".5", "INR"), 50n);
  assert.equal(parseAmount("1500", "JPY"), 1500n);
  assert.equal(parseAmount("1.2345", "KWD"), 1234n); // half-even: 1234.5 → 1234
  assert.equal(parseAmount("0.125", "USD"), 12n); // 12.5 → 12 (even)
  assert.equal(parseAmount("0.135", "USD"), 14n); // 13.5 → 14 (even)
  assert.equal(parseAmount("", "INR"), null);
  assert.equal(parseAmount("abc", "INR"), null);
  assert.equal(parseAmount("-5", "INR"), null);
  assert.equal(parseAmount("1.2.3", "INR"), null);
});

test("toDecimalString pads correctly", () => {
  assert.equal(toDecimalString(5n, "INR"), "0.05");
  assert.equal(toDecimalString(123456n, "INR"), "1234.56");
  assert.equal(toDecimalString(-5n, "INR"), "-0.05");
  assert.equal(toDecimalString(1500n, "JPY"), "1500");
  assert.equal(toDecimalString(1234n, "KWD"), "1.234");
});

test("formatMoney uses the currency's decimals", () => {
  assert.match(formatMoney(123456n, "INR"), /1,234\.56/);
  assert.match(formatMoney(1500n, "JPY", "en-US"), /1,500/);
});

test("convertMinor rounds once, half-even, across exponents", () => {
  // 10.00 USD at 83.25 → 832.50 INR
  assert.equal(convertMinor(1000n, "USD", "INR", "83.25"), 83250n);
  // 1500 JPY (exp 0) at 0.5612 INR → 841.80 INR (exp 2)
  assert.equal(convertMinor(1500n, "JPY", "INR", "0.5612"), 84180n);
  // 1.000 KWD (exp 3) at 270.5 INR → 270.50 INR
  assert.equal(convertMinor(1000n, "KWD", "INR", "270.5"), 27050n);
  // half-even at exactly .5
  assert.equal(convertMinor(1n, "USD", "INR", "0.5"), 0n);
  assert.equal(convertMinor(3n, "USD", "INR", "0.5"), 2n);
  assert.equal(convertMinor(500n, "INR", "INR", "99"), 500n); // same currency ignores rate
  assert.throws(() => convertMinor(100n, "USD", "INR", "0"));
});

test("normaliseRate keeps 12 significant digits", () => {
  assert.equal(normaliseRate(83.123456789012345), "83.123456789");
  assert.equal(normaliseRate("0.000123456789123456"), "0.000123456789123");
  assert.throws(() => normaliseRate("-1"));
});
