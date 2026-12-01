import { parseAmount } from "../money/money.ts";

/**
 * Turns one line like "dinner 2400 all", "ferry $30 card" or "taxi 500 bala chitra paid by dev"
 * into an expense draft. Runs on the phone, offline, no AI: a small fixed grammar.
 */
export type QuickContext = {
  members: Array<{ id: string; name: string; isOwner: boolean }>;
  wallets: Array<{ id: string; name: string; holderMemberId: string; currency: string }>;
  baseCurrency: string;
  lastCurrency?: string;
};
export type QuickDraft = {
  title: string;
  amount: string; // decimal as typed, e.g. "2400" or "30.5"
  minor: bigint;
  currency: string;
  category: string;
  payerId: string;
  walletId: string | null;
  payMethod: "cash" | "card" | "upi" | null;
  participantIds: string[]; // everyone when not named
};

const SYMBOLS: Record<string, string> = { "₹": "INR", "$": "USD", "€": "EUR", "£": "GBP", "¥": "JPY", "฿": "THB", "₫": "VND", "₩": "KRW", "rs": "INR", "rs.": "INR" };
const CODES = new Set(["INR", "USD", "EUR", "GBP", "JPY", "THB", "SGD", "AED", "MYR", "IDR", "VND", "LKR", "NPR", "AUD", "CAD", "CHF", "KRW", "HKD", "NZD", "QAR", "SAR", "TRY", "ZAR", "PHP", "BDT", "MVR"]);
const CATEGORY_WORDS: Array<[string, RegExp]> = [
  ["food", /^(dinner|lunch|breakfast|brunch|food|coffee|cafe|chai|tea|drinks?|beers?|bar|snacks?|meal|pizza|biryani|dessert|ice ?cream|restaurant|groceries)$/i],
  ["travel", /^(taxi|cab|uber|ola|grab|auto|rickshaw|ferry|boat|flight|train|bus|metro|fuel|petrol|diesel|toll|parking|scooters?|bike|rental|transfer)$/i],
  ["stay", /^(hotel|hostel|airbnb|stay|room|villa|resort|homestay|camp)$/i],
  ["activities", /^(tickets?|entry|tour|dive|diving|scuba|trek|museum|park|show|spa|massage|class|safari|snorkel(ing)?)$/i],
  ["shopping", /^(shopping|souvenirs?|gifts?|clothes|market|sim|shop)$/i],
];
const ALL = /^(all|everyone|everybody|us|group)$/i;

/** Best-guess category from any text (a quick-add line or a statement description). */
export function guessCategory(text: string): string {
  const words = text.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  return CATEGORY_WORDS.find(([, re]) => words.some((w) => re.test(w)))?.[0] ?? "other";
}
const ME = /^(me|i|you|myself)$/i;

export function parseQuickAdd(text: string, ctx: QuickContext): { ok: true; draft: QuickDraft } | { ok: false; error: string } {
  const raw = text.trim();
  if (!raw) return { ok: false, error: "Type something like: dinner 2400 all" };
  // Split into words, keeping "paid by X" together.
  const lower = raw.replace(/\s+/g, " ");
  let tokens = lower.split(" ");

  // Amount and currency
  let amount: string | null = null;
  let currency: string | null = null;
  const rest: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const code = t.toUpperCase();
    const m = t.match(/^([₹$€£¥฿₫₩]|rs\.?)?(\d[\d,]*(?:\.\d+)?)(k)?([a-z]{3})?$/i);
    if (!amount && m && (m[2].replace(/,/g, "").length > 0)) {
      let num = m[2].replace(/,/g, "");
      if (m[3]) num = String(Number(num) * 1000);
      amount = num;
      if (m[1]) currency = SYMBOLS[m[1].toLowerCase()] ?? null;
      if (m[4] && CODES.has(m[4].toUpperCase())) currency = m[4].toUpperCase();
      continue;
    }
    if (CODES.has(code) && !currency) { currency = code; continue; }
    if (SYMBOLS[t.toLowerCase()] && !currency) { currency = SYMBOLS[t.toLowerCase()]; continue; }
    rest.push(t);
  }
  if (!amount) return { ok: false, error: "Add an amount, like: dinner 2400 all" };

  // "paid by X" / "X paid"
  const nameMatch = (w: string) => {
    if (ME.test(w)) return ctx.members.find((m) => m.isOwner)?.id ?? null;
    const lw = w.toLowerCase();
    const exact = ctx.members.find((m) => m.name.toLowerCase() === lw || m.name.toLowerCase().split(/\s+/)[0] === lw);
    return exact?.id ?? null;
  };
  let payerId: string | null = null;
  let walletId: string | null = null;
  let wantCard = false;
  let payMethod: "cash" | "upi" | null = null;
  const words: string[] = [];
  tokens = rest;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (/^paid$/i.test(t) && /^by$/i.test(tokens[i + 1] ?? "") && tokens[i + 2]) {
      const id = nameMatch(tokens[i + 2]);
      if (id) { payerId = id; i += 2; continue; }
    }
    if (/^(card|forex|credit|debit)$/i.test(t) && ctx.wallets.length > 0) { wantCard = true; continue; }
    if (/^cash$/i.test(t)) { payMethod = "cash"; continue; }
    if (/^(upi|gpay|phonepe|paytm)$/i.test(t)) { payMethod = "upi"; continue; }
    const w = ctx.wallets.find((x) => x.name.toLowerCase().split(/\s+/)[0] === t.toLowerCase());
    if (w && !nameMatch(t)) { walletId = w.id; continue; }
    if (/^paid$/i.test(t) && words.length > 0 && nameMatch(words[words.length - 1])) {
      payerId = nameMatch(words.pop()!)!;
      continue;
    }
    words.push(t);
  }

  // Who it's for
  let participants: string[] | null = null;
  const titleWords: string[] = [];
  for (const w of words) {
    if (ALL.test(w)) { participants = ctx.members.map((m) => m.id); continue; }
    if (/^(and|with|for|split|between|&)$/i.test(w)) continue;
    const id = nameMatch(w);
    if (id) { participants = [...new Set([...(participants && participants.length !== ctx.members.length ? participants : []), id])]; continue; }
    titleWords.push(w);
  }
  // "card" means the payer's own card (yours by default); naming a card picks it directly.
  if (wantCard && !walletId) {
    const who = payerId ?? ctx.members.find((m) => m.isOwner)?.id;
    walletId = (ctx.wallets.find((x) => x.holderMemberId === who) ?? ctx.wallets[0]).id;
  }
  const payer = walletId ? ctx.wallets.find((x) => x.id === walletId)!.holderMemberId : payerId ?? ctx.members.find((m) => m.isOwner)?.id ?? ctx.members[0]?.id;
  if (!payer) return { ok: false, error: "Add people to the trip first" };
  // Naming only others means "split between them"; the payer is added only if named.
  if (!participants || participants.length === 0) participants = ctx.members.map((m) => m.id);

  const cur = currency ?? (walletId ? ctx.wallets.find((x) => x.id === walletId)!.currency : ctx.lastCurrency ?? ctx.baseCurrency);
  const minor = parseAmount(amount, cur);
  if (minor === null || minor <= 0n) return { ok: false, error: "That amount doesn't look right" };
  const category = CATEGORY_WORDS.find(([, re]) => titleWords.some((w) => re.test(w)))?.[0] ?? "other";
  const title = titleWords.join(" ").trim();
  return {
    ok: true,
    draft: {
      title: title ? title[0].toUpperCase() + title.slice(1) : category === "other" ? "Expense" : category[0].toUpperCase() + category.slice(1),
      amount, minor, currency: cur, category, payerId: payer, walletId, payMethod: walletId ? "card" : payMethod, participantIds: participants,
    },
  };
}
