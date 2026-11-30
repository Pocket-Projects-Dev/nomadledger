import { parseAmount } from "../money/money.ts";

/**
 * Reads transactions pasted from a card app, bank statement or CSV. Every bank formats these
 * differently, so this is deliberately forgiving: it finds a date, an amount and a description
 * on each line and lets you untick anything it got wrong before importing.
 */
export type StatementRow = {
  date: string; // YYYY-MM-DD
  description: string;
  amount: string; // decimal string
  minor: bigint;
  currency: string;
  credit: boolean; // a load, refund or reversal, not a spend
};

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const CODE = /\b(INR|USD|EUR|GBP|JPY|THB|SGD|AED|MYR|IDR|VND|LKR|NPR|AUD|CAD|CHF|KRW|HKD|NZD|QAR|SAR|TRY|ZAR|PHP|BDT|MVR)\b/;
const SYM: Record<string, string> = { "₹": "INR", "$": "USD", "€": "EUR", "£": "GBP", "¥": "JPY", "฿": "THB" };
const pad = (n: number) => String(n).padStart(2, "0");

function findDate(line: string, year: number): { date: string; rest: string } | null {
  const tries: Array<[RegExp, (m: RegExpMatchArray) => [number, number, number] | null]> = [
    [/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/, (m) => [+m[1], +m[2], +m[3]]],
    [/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b/, (m) => [m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]]], // day first (India)
    [/\b(\d{1,2})[ -]([A-Za-z]{3,4})[a-z]*[ -,]*(\d{4})?\b/, (m) => (MONTHS[m[2].toLowerCase()] ? [m[3] ? +m[3] : year, MONTHS[m[2].toLowerCase()], +m[1]] : null)],
    [/\b([A-Za-z]{3,4})[a-z]* (\d{1,2}),? ?(\d{4})?\b/, (m) => (MONTHS[m[1].toLowerCase()] ? [m[3] ? +m[3] : year, MONTHS[m[1].toLowerCase()], +m[2]] : null)],
  ];
  for (const [re, toYmd] of tries) {
    const m = line.match(re);
    if (!m) continue;
    const ymd = toYmd(m);
    if (!ymd) continue;
    const [y, mo, d] = ymd;
    if (mo < 1 || mo > 12 || d < 1 || d > 31) continue;
    return { date: `${y}-${pad(mo)}-${pad(d)}`, rest: line.replace(m[0], " ") };
  }
  return null;
}

export function parseStatement(text: string, opts: { defaultCurrency: string; year: number }): StatementRow[] {
  const rows: StatementRow[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/\t/g, " ").replace(/"/g, "").trim();
    if (line.length < 6) continue;
    const found = findDate(line, opts.year);
    if (!found) continue;
    let rest = found.rest;
    const codeMatch = rest.match(CODE);
    const symMatch = rest.match(/[₹$€£¥฿]/);
    const currency = codeMatch?.[1] ?? (symMatch ? SYM[symMatch[0]] : opts.defaultCurrency);
    // Amounts: numbers with 2 decimals, or with thousands separators, optionally signed.
    const amounts = [...rest.matchAll(/(-|\()?[₹$€£¥฿]?\s?(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+\.\d{1,2})\)?\s*(CR|DR|Cr|Dr)?/g)];
    if (amounts.length === 0) continue;
    const pick = amounts[0]; // with "amount, balance" layouts, the amount comes first
    const value = pick[2].replace(/,/g, "");
    const minor = parseAmount(value, currency);
    if (minor === null || minor <= 0n) continue;
    const credit = /\b(CR|credit|refund|reversal|load(ed)?|top[- ]?up|cashback)\b/i.test(line) && !/\bDR\b/.test(pick[0]) || /CR$/i.test(pick[0].trim());
    for (const a of amounts) rest = rest.replace(a[0], " ");
    const description = rest
      .replace(CODE, " ").replace(/[,;|]+/g, " ").replace(/\b(DR|CR|POS|ECOM|PURCHASE|TXN|REF|NO)\b[:#]?/gi, " ")
      .replace(/\b\d{6,}\b/g, " ").replace(/\s+/g, " ").trim();
    const nice = description.toLowerCase().replace(/(^|\s|[*/-])([a-z])/g, (_, s: string, c: string) => s + c.toUpperCase()).slice(0, 60) || "Card spend";
    rows.push({ date: found.date, description: nice, amount: value, minor, currency, credit });
  }
  return rows;
}

/** Was this spend already logged? Same day (±1) and same amount in the same currency. */
export function isLikelyDuplicate(row: StatementRow, existing: Array<{ localDate: string; originalAmount: string; originalCurrency: string }>): boolean {
  const day = Date.parse(`${row.date}T00:00:00Z`);
  return existing.some((e) => e.originalCurrency === row.currency && BigInt(e.originalAmount) === row.minor && Math.abs(Date.parse(`${e.localDate}T00:00:00Z`) - day) <= 86_400_000);
}
