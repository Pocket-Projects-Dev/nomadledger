import type { LocalPlanItem } from "../local/types.ts";

/**
 * Display helpers shared by the owner's Plan tab and friends' pages.
 * Kept free of database and validation code so friends' pages stay small.
 */

const DAY_MS = 86_400_000;
const utc = (d: string) => Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10)));
export const nightsBetween = (from: string, to: string) => Math.round((utc(to) - utc(from)) / DAY_MS);

const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });

/** "Sat, 12 Dec – Mon, 14 Dec · 2 nights", or a single day. */
export function stopDates(b: Pick<LocalPlanItem, "startsOn" | "endsOn">): string {
  if (!b.startsOn) return "";
  if (!b.endsOn || b.endsOn <= b.startsOn) return fmt(b.startsOn);
  const n = nightsBetween(b.startsOn, b.endsOn);
  return `${fmt(b.startsOn)} – ${fmt(b.endsOn)} · ${n} ${n === 1 ? "night" : "nights"}`;
}

/** Who still has to tick an item: everyone, the people it's assigned to, or (shared) its one bringer. Null: anyone's tick counts. */
export function whoTicks(item: Pick<LocalPlanItem, "kind" | "scope" | "assigneeIds">, memberIds: string[]): string[] | null {
  if (item.kind !== "pack") return null; // group items: anyone's tick means done
  if (item.scope === "each") return memberIds;
  if (item.scope === "some" || item.scope === "shared") return item.assigneeIds.length ? item.assigneeIds.filter((id) => memberIds.includes(id)) : null;
  return memberIds;
}

/** Stops in date order (undated last), then by position. */
export function sortStops<T extends Pick<LocalPlanItem, "startsOn" | "position">>(bases: T[]): T[] {
  return [...bases].sort((a, b) => {
    const x = a.startsOn ?? "9999", y = b.startsOn ?? "9999";
    return x < y ? -1 : x > y ? 1 : a.position - b.position;
  });
}

/** Is this stop happening on the given day? */
export const isNow = (b: Pick<LocalPlanItem, "startsOn" | "endsOn">, today: string) =>
  !!b.startsOn && b.startsOn <= today && (b.endsOn ?? b.startsOn) >= today;

/** The short label beside a packing item: progress, or who's bringing a shared one. */
export function packLabel(
  p: Pick<LocalPlanItem, "scope" | "assigneeIds" | "kind">,
  memberIds: string[],
  packedBy: string[],
  nameOf: (id: string) => string,
): string {
  if (p.scope === "shared") {
    if (p.assigneeIds.length) return `${p.assigneeIds.map(nameOf).join(", ")} ${p.assigneeIds.length === 1 && nameOf(p.assigneeIds[0]) !== "You" ? "brings it" : "bring it"}`;
    return packedBy.length ? `${packedBy.map(nameOf).join(", ")} ${packedBy.length === 1 && nameOf(packedBy[0]) !== "You" ? "has it" : "have it"}` : "Who's bringing it?";
  }
  const who = whoTicks(p, memberIds);
  if (who === null) return `${packedBy.length} packed · if you need it`;
  return `${packedBy.filter((id) => who.includes(id)).length}/${who.length}`;
}

/** The first phone number in a stay's details, for a "Call host" button. */
export function phoneIn(text: string | null | undefined): string | null {
  const m = text?.match(/\+?\d[\d -]{7,}\d/);
  return m ? m[0].replace(/[\s-]+/g, "") : null;
}
