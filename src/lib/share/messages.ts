import { formatMoney, toDecimalString } from "../money/money.ts";
import type { Transfer } from "../ledger/simplify.ts";
import type { LocalMember, LocalTrip } from "../local/types.ts";

/** Link a friend opens to see what they owe and pay it. `memberId` opens their personal view. */
/** The trip link, or one person's own link (with their key, when known, so their private documents open). */
export function guestLink(origin: string, token: string, memberId?: string, key?: string | null): string {
  return `${origin}/g/${token}${memberId ? `?p=${memberId}${key ? `&k=${key}` : ""}` : ""}`;
}

export function upiNote(trip: LocalTrip): string {
  return `${trip.name} · NomadLedger`.slice(0, 50);
}

/** A friendly WhatsApp nudge to one person, listing exactly whom they pay and how much. */
export function reminderText(input: {
  trip: LocalTrip; member: LocalMember; owes: Transfer[]; nameOf: (id: string) => string; link: string | null;
}): string {
  const { trip, member, owes, nameOf, link } = input;
  const total = owes.reduce((s, t) => s + t.amount, 0n);
  const first = member.displayName.split(/\s+/)[0];
  const lines = [`Hi ${first}! Settling up ${trip.emoji} ${trip.name}.`];
  if (owes.length === 1) {
    lines.push(`You owe ${nameOf(owes[0].to)} ${formatMoney(owes[0].amount, trip.baseCurrency)}.`);
  } else {
    lines.push(`You owe ${formatMoney(total, trip.baseCurrency)} in all:`);
    for (const t of owes) lines.push(`• ${formatMoney(t.amount, trip.baseCurrency)} to ${nameOf(t.to)}`);
  }
  if (link) lines.push(`Details and one-tap UPI: ${link}`);
  return lines.join("\n");
}

/** One message for the group chat: who pays whom, plus the shared link. */
export function groupSummaryText(input: {
  trip: LocalTrip; transfers: Transfer[]; totalSpent: bigint; nameOf: (id: string) => string; link: string | null;
}): string {
  const { trip, transfers, totalSpent, nameOf, link } = input;
  const lines = [`${trip.emoji} ${trip.name}: ${formatMoney(totalSpent, trip.baseCurrency)} spent.`];
  if (transfers.length === 0) lines.push("Everyone is square. 🎉");
  else {
    lines.push("To settle up:");
    for (const t of transfers) lines.push(`• ${nameOf(t.from)} → ${nameOf(t.to)}: ${formatMoney(t.amount, trip.baseCurrency)}`);
  }
  if (link) lines.push(`See your share and pay by UPI: ${link}`);
  return lines.join("\n");
}

/** Amount as plain decimal, as UPI expects ("1234.50"). */
export const upiAmount = (minor: bigint) => toDecimalString(minor, "INR");
