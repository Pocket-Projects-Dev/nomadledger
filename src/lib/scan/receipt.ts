/**
 * Receipt and UPI screenshot reader (F4). Takes the text Google Vision read from a photo and
 * guesses amount, currency, what it was for and the day. Pure and offline: the text is never
 * stored, only these four guesses go back to the form, where the person checks them before saving.
 */
export type ReceiptGuess = {
  amount: string | null;          // "37317.50"
  currency: string;               // LKR, INR, USD … (the hint when the text doesn't say)
  title: string | null;           // merchant, or who a UPI payment went to
  date: string | null;            // YYYY-MM-DD
  how: "keyword" | "currency" | "largest" | null; // how the amount was found (for tests and the hint text)
};

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

// Most specific first. "Sub total", "total qty" and friends never count.
const TOTAL_WORDS: RegExp[] = [
  /\bgrand\s*total\b/i,
  /\bnet\s*(total|amount|payable)\b/i,
  /\b(amount|total)\s*(due|payable)\b/i,
  /\bbill\s*(amount|total)\b/i,
  /\btotal\s*amount\b/i,
  /\btotal\b/i,
];
const NOT_TOTAL = /\b(sub\s*-?\s*total|total\s*(qty|quantity|items?|savings?|discount|tax|vat|gst)|items?\s*total)\b/i;
// A number on one of these lines is money handed over or given back, not the bill.
const NOT_BILL = /\b(cash|tender(ed)?|change|balance|paid\s*amount|card\s*no|refund|round(ing)?\s*off)\b/i;

/** Numbers like 1,250 · 1,250.00 · 12 500,00 · 37317.5 as minor-unit strings with 2 decimals, plus whether it had decimals. */
function numbersIn(line: string): Array<{ value: number; text: string; decimals: boolean; index: number }> {
  const out: Array<{ value: number; text: string; decimals: boolean; index: number }> = [];
  // Skip masked card/account numbers (XXXX1234, ****1234), phone numbers and long ids.
  const cleaned = line.replace(/[x*•]{2,}\s*\d+/gi, " ").replace(/\+?\d[\d ]{9,}\d/g, (m) => (/[.,]\d{2}$/.test(m) ? m : " "));
  const re = /(?<![\d.,])(\d{1,3}(?:[,\s]\d{3})+|\d+)(?:[.,](\d{1,2}))?(?![\d])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cleaned))) {
    const whole = m[1].replace(/[,\s]/g, "");
    if (whole.length > 9) continue;
    const dec = m[2] ?? "";
    // "12/03/2026", "21:14": parts of dates and times aren't money.
    const before = cleaned[m.index - 1] ?? "", after = cleaned.slice(m.index + m[0].length, m.index + m[0].length + 2);
    if (/[/:.-]/.test(before) || /^[/:]/.test(after) || /^[.,-]\d/.test(after)) continue;
    out.push({ value: Number(`${whole}.${dec.padEnd(2, "0")}`), text: `${whole}.${dec.padEnd(2, "0")}`, decimals: dec.length === 2, index: m.index });
  }
  return out;
}

const CURRENCY_MARK = /(₹|\bRs\.?|\bINR\b|\bLKR\b|\bUSD\b|\$|\bSLR\b|\bAED\b|\bEUR\b|€|\bGBP\b|£)/i;

function currencyOf(text: string, hint: string): string {
  if (/\bLKR\b|\bSLR\b|රු/i.test(text)) return "LKR";
  if (/₹|\bINR\b/i.test(text)) return "INR";
  if (/\bUSD\b|US\$|\$\s?\d/i.test(text)) return "USD";
  if (/€|\bEUR\b/i.test(text)) return "EUR";
  if (/£|\bGBP\b/i.test(text)) return "GBP";
  if (/\bAED\b/i.test(text)) return "AED";
  // "Rs" is used in both India and Sri Lanka: the trip decides (LKR during the trip).
  return hint;
}

const letters = (l: string) => l.replace(CURRENCY_MARK, " ").replace(/[^a-z]/gi, "").length;
const isLabel = (l: string) => letters(l) >= 3 && numbersIn(l).length === 0 && !/\d/.test(l);
const isCurrencyOnly = (l: string) => /^\s*(₹|rs\.?|inr|lkr|usd|\$)\s*$/i.test(l);
const isNumberOnly = (l: string) => letters(l) === 0 && numbersIn(l).length === 1;

function amountOf(lines: string[]): { amount: string; how: ReceiptGuess["how"] } | null {
  // 1. A total line: the number on it, or (columns read apart) on the next line or two.
  for (const word of TOTAL_WORDS) {
    for (let i = lines.length - 1; i >= 0; i--) {
      const l = lines[i];
      if (!word.test(l) || NOT_TOTAL.test(l)) continue;
      const here = numbersIn(l.slice(l.search(word)));
      if (here.length) return { amount: here[here.length - 1].text, how: "keyword" };
      // Columns read apart: a run of labels, then a run of numbers. Same count: match them up by position.
      let a = i, b = i;
      while (a > 0 && isLabel(lines[a - 1])) a--;
      while (b + 1 < lines.length && isLabel(lines[b + 1])) b++;
      let j = b + 1;
      while (j < lines.length && isCurrencyOnly(lines[j])) j++;
      const values: string[] = [];
      while (j < lines.length && isNumberOnly(lines[j])) values.push(numbersIn(lines[j])[0].text), j++;
      if (values.length === b - a + 1) return { amount: values[i - a], how: "keyword" };
      if (b === i && values.length) return { amount: values[0], how: "keyword" };
    }
  }
  // 2. A number written with a currency mark (UPI screenshots: "₹1,250", "₹ 450"). Largest wins.
  const marked: number[] = [];
  lines.forEach((l, i) => {
    if (NOT_BILL.test(l)) return;
    const markAt = l.search(CURRENCY_MARK);
    if (markAt < 0) {
      // A mark alone on the line before ("₹" and "450" read as two lines).
      if (i > 0 && /^\s*(₹|rs\.?|inr|lkr|\$)\s*$/i.test(lines[i - 1])) numbersIn(l).forEach((n) => marked.push(n.value));
      return;
    }
    for (const n of numbersIn(l)) if (Math.abs(n.index - markAt) <= 6 || n.index > markAt) marked.push(n.value);
  });
  if (marked.length) return { amount: Math.max(...marked).toFixed(2), how: "currency" };
  // 3. The largest number with two decimals, leaving out cash handed over and change.
  const dec = lines.filter((l) => !NOT_BILL.test(l)).flatMap(numbersIn).filter((n) => n.decimals && n.value > 0);
  if (dec.length) return { amount: Math.max(...dec.map((n) => n.value)).toFixed(2), how: "largest" };
  return null;
}

function validDate(y: number, m: number, d: number): string | null {
  if (y < 100) y += 2000;
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1) return null;
  return dt.toISOString().slice(0, 10);
}

export function dateOf(text: string): string | null {
  let m: RegExpExecArray | null;
  // 2026-12-13
  if ((m = /\b(20\d{2})-(\d{1,2})-(\d{1,2})\b/.exec(text))) { const v = validDate(+m[1], +m[2], +m[3]); if (v) return v; }
  // 13 Dec 2026 · 9 December, 2026 · 09-Dec-26
  const mon = "(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*";
  if ((m = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?[\\s\\-./]+${mon}[\\s\\-.,/]+(\\d{2,4})\\b`, "i").exec(text))) {
    const v = validDate(+m[3], MONTHS[m[2].toLowerCase()], +m[1]); if (v) return v;
  }
  // Dec 13, 2026
  if ((m = new RegExp(`\\b${mon}\\s+(\\d{1,2})(?:st|nd|rd|th)?,?\\s+(\\d{4})\\b`, "i").exec(text))) {
    const v = validDate(+m[3], MONTHS[m[1].toLowerCase()], +m[2]); if (v) return v;
  }
  // 13/12/2026 · 13-12-26 · 13.12.2026: day first (India and Sri Lanka)
  const re = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})\b/g;
  while ((m = re.exec(text))) {
    const v = validDate(+m[3], +m[2], +m[1]);
    if (v) return v;
  }
  return null;
}

const NOT_A_NAME = /(\btax\s*invoice\b|\binvoice\b|\breceipt\b|\bbill\s*(no|#)|\bwelcome\b|\bthank|\bgstin\b|\bgst\b|\bvat\s*(no|reg)|\btel\b|\bphone\b|\bmobile\b|\bdate\b|\btime\b|\btable\b|\border\b|\bcashier\b|\bserver\b|\bkot\b|\btoken\b|www\.|\.com\b|@|\btransaction\b|\bsuccessful|\bcompleted\b|\bupi\b|\bref\b|\bbank\b|\bdebited\b|\bcredited\b|\bstatus\b)/i;

function niceCase(s: string): string {
  const t = s.replace(/\s+/g, " ").trim();
  if (t !== t.toUpperCase() || !/[A-Z]/.test(t)) return t;
  return t.toLowerCase().replace(/\b([a-z])/g, (c) => c.toUpperCase());
}

function titleOf(lines: string[]): string | null {
  // UPI apps: "Paid to X", "To X", "Paid Successfully to X", "Sent to X", with X on the same or next line.
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*(?:paid(?:\s+successfully)?\s+to|payment\s+to|sent\s+to|to)\b[:\s]*(.*)$/i.exec(lines[i]);
    if (!m) continue;
    const rest = m[1].trim();
    const cand = rest && /[a-z]{2,}/i.test(rest) ? rest : (lines[i + 1] ?? "").trim();
    if (cand && /[a-z]{2,}/i.test(cand) && !/@/.test(cand) && !NOT_A_NAME.test(cand)) return niceCase(cand).slice(0, 80);
  }
  // A receipt: the first line that reads like a name.
  for (const raw of lines.slice(0, 8)) {
    const l = raw.trim();
    const letters = (l.match(/[a-z]/gi) ?? []).length;
    const digits = (l.match(/\d/g) ?? []).length;
    if (letters < 3 || digits > letters / 2 || NOT_A_NAME.test(l) || /^\W*\d{1,2}:\d{2}/.test(l) || CURRENCY_MARK.test(l)) continue;
    return niceCase(l.replace(/[|*_=~]+/g, " ")).slice(0, 80);
  }
  return null;
}

export function parseReceipt(text: string, hintCurrency: string): ReceiptGuess {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const a = amountOf(lines);
  return {
    amount: a?.amount ?? null,
    currency: currencyOf(text, hintCurrency),
    title: titleOf(lines),
    date: dateOf(text),
    how: a?.how ?? null,
  };
}

/** "37317.50" in LKR → the amount box text "37317.5" style used by the expense form. */
export const amountInputText = (amount: string) => amount.replace(/\.00$/, "").replace(/(\.\d)0$/, "$1");
