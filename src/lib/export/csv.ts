import { toDecimalString } from "../money/money.ts";
import type { LocalExpense, LocalMember, LocalSettlement, LocalTopup, LocalTrip, LocalWallet } from "../local/types.ts";
import type { TripSummary } from "../ledger/summary.ts";

/** One spreadsheet cell, quoted per RFC 4180 and defused so Excel never runs it as a formula. */
export function cell(value: string | number | null | undefined): string {
  let s = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const row = (cells: Array<string | number | null | undefined>) => cells.map(cell).join(",");

/**
 * The whole trip as a CSV that opens cleanly in Excel, Google Sheets and Numbers:
 * expenses with each person's share, then payments, then final balances.
 */
export function tripCsv(input: {
  trip: LocalTrip; members: LocalMember[]; expenses: LocalExpense[]; settlements: LocalSettlement[]; summary: TripSummary;
  wallets?: LocalWallet[]; topups?: LocalTopup[];
  categoryLabel: (id: string) => string;
}): string {
  const wallets = input.wallets ?? [];
  const cardName = (id: string | null | undefined) => (id ? wallets.find((w) => w.id === id)?.name ?? "Card" : null);
  const { trip, expenses, settlements, summary } = input;
  const base = trip.baseCurrency;
  const people = input.members.filter((m) => !m.deleted);
  const nameOf = (id: string) => input.members.find((m) => m.id === id)?.displayName ?? "Unknown";
  const money = (minor: string | bigint) => toDecimalString(BigInt(minor), base);

  const lines: string[] = [];
  lines.push(row([`${trip.name} (amounts in ${base})`]));
  lines.push(row(["Date", "What", "Category", "Paid by", "Amount", "Currency", "Rate", `Total in ${base}`, ...people.map((p) => `${p.displayName}'s share`), "Note"]));
  const live = expenses.filter((e) => !e.deleted).sort((a, b) => (a.localDate === b.localDate ? a.createdAt.localeCompare(b.createdAt) : a.localDate.localeCompare(b.localDate)));
  for (const e of live) {
    lines.push(row([
      e.localDate, e.title, input.categoryLabel(e.category), cardName(e.walletId) ?? nameOf(e.payerMemberId),
      toDecimalString(BigInt(e.originalAmount), e.originalCurrency), e.originalCurrency,
      e.originalCurrency === base ? "" : e.fxRate, money(e.baseAmount),
      ...people.map((p) => (e.shares[p.id] ? money(e.shares[p.id]) : "")), e.notes ?? "",
    ]));
  }
  const total = live.reduce((s, e) => s + BigInt(e.baseAmount), 0n);
  lines.push(row(["", "Total", "", "", "", "", "", money(total)]));

  const paid = settlements.filter((s) => !s.deleted).sort((a, b) => a.localDate.localeCompare(b.localDate));
  if (paid.length > 0) {
    lines.push("");
    lines.push(row(["Payments"]));
    lines.push(row(["Date", "From", "To", `Amount in ${base}`, "Method"]));
    for (const s of paid) lines.push(row([s.localDate, nameOf(s.fromMemberId), nameOf(s.toMemberId), money(s.amount), s.method.toUpperCase()]));
  }

  const tops = (input.topups ?? []).filter((t) => !t.deleted).sort((a, b) => a.localDate.localeCompare(b.localDate));
  if (tops.length > 0) {
    lines.push("");
    lines.push(row(["Card top-ups"]));
    lines.push(row(["Date", "Card", "Who", `Amount in ${base}`, "Arrived on card", "Note"]));
    for (const t of tops) {
      const w = wallets.find((x) => x.id === t.walletId);
      lines.push(row([t.localDate, w?.name ?? "Card", nameOf(t.memberId), money(t.amount),
        t.loadedAmount && w ? `${toDecimalString(BigInt(t.loadedAmount), w.currency)} ${w.currency}` : "", t.note ?? ""]));
    }
  }

  lines.push("");
  lines.push(row(["Balances"]));
  lines.push(row(["Person", `Balance in ${base}`, "Meaning"]));
  for (const p of people) {
    const v = summary.balances[p.id] ?? 0n;
    lines.push(row([p.displayName, money(v), v > 0n ? "is owed" : v < 0n ? "owes" : "settled"]));
  }
  // A byte-order mark makes Excel read the file as UTF-8 (names, ₹ and emoji survive).
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

export function csvFileName(trip: LocalTrip): string {
  const slug = trip.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "trip";
  return `${slug}-nomadledger.csv`;
}
