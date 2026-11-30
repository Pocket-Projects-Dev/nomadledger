import { formatMoney } from "../money/money.ts";

/** Turns two saved versions of an expense into plain-language changes, e.g. "Amount ₹1,000.00 → ₹1,200.00". */
export function describeExpenseChange(
  prev: Record<string, unknown> | null,
  next: Record<string, unknown>,
  nameOf: (id: string) => string,
): string[] {
  const amount = (s: Record<string, unknown>) => {
    try { return formatMoney(BigInt(String(s.original_amount ?? 0)), String(s.original_currency ?? "INR")); } catch { return "?"; }
  };
  if (!prev) return next.deleted ? ["Deleted"] : [`Added: ${String(next.title ?? "")}, ${amount(next)}`];
  if (!prev.deleted && next.deleted) return ["Deleted"];
  if (prev.deleted && !next.deleted) return ["Restored"];

  const out: string[] = [];
  if (prev.title !== next.title) out.push(`Name: ${String(prev.title)} → ${String(next.title)}`);
  if (prev.original_amount !== next.original_amount || prev.original_currency !== next.original_currency) out.push(`Amount: ${amount(prev)} → ${amount(next)}`);
  if (prev.local_date !== next.local_date) out.push(`Date: ${String(prev.local_date)} → ${String(next.local_date)}`);
  if (prev.payer_member_id !== next.payer_member_id) out.push(`Paid by: ${nameOf(String(prev.payer_member_id))} → ${nameOf(String(next.payer_member_id))}`);
  if (JSON.stringify(prev.split) !== JSON.stringify(next.split)) out.push(splitChange(prev.split, next.split, nameOf));
  if (prev.category !== next.category) out.push(`Category: ${String(prev.category)} → ${String(next.category)}`);
  if (prev.fx_method === "provisional" && next.fx_method === "daily") {
    out.push(`Offline rate replaced by the official one: ${String(prev.fx_rate)} → ${String(next.fx_rate)}`);
  } else if (String(prev.fx_rate) !== String(next.fx_rate) && prev.original_currency === next.original_currency && next.fx_method !== "same") {
    out.push(`Exchange rate: ${String(prev.fx_rate)} → ${String(next.fx_rate)}`);
  }
  if (!prev.fx_ref_rate && next.fx_ref_rate) out.push(`Official rate noted (${String(next.fx_ref_rate)}) to measure the card markup`);
  if ((prev.notes ?? null) !== (next.notes ?? null)) out.push(next.notes ? `Note: ${String(next.notes)}` : "Note removed");
  return out.length > 0 ? out : ["Saved with no visible change"];
}

function splitChange(a: unknown, b: unknown, nameOf: (id: string) => string): string {
  const kind = (s: unknown) => ({ equal: "equally", exact: "by exact amounts", percent: "by percentage", shares: "by shares" })[(s as { type?: string })?.type ?? ""] ?? "differently";
  const people = (s: unknown) => {
    const x = s as { type?: string; members?: string[]; amounts?: object; bps?: object; shares?: object };
    const ids = x?.type === "equal" ? x.members ?? [] : Object.keys(x?.amounts ?? x?.bps ?? x?.shares ?? {});
    return new Set(ids);
  };
  const pa = people(a), pb = people(b);
  const added = [...pb].filter((id) => !pa.has(id)).map(nameOf);
  const removed = [...pa].filter((id) => !pb.has(id)).map(nameOf);
  const parts = [`Split ${kind(a) === kind(b) ? kind(b) : `${kind(a)} → ${kind(b)}`}`];
  if (added.length) parts.push(`added ${added.join(", ")}`);
  if (removed.length) parts.push(`removed ${removed.join(", ")}`);
  if (parts.length === 1 && kind(a) === kind(b)) parts.push("shares changed");
  return parts.join(", ");
}
