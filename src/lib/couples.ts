/**
 * Couples (v17, migration 016): a private checklist for two people on a trip.
 * Pure helpers shared by the app, the friends' page and the server.
 */

export type CoupleItem = { id: string; section: string; title: string; done: boolean; position: number };
export type CoupleSpace = { coupleId: string; partnerId: string | null; items: CoupleItem[] };
export type Couple = { id: string; members: string[] };

export type CoupleChange =
  | { op: "save"; id: string; section: string; title: string; done: boolean; position: number }
  | { op: "delete"; id: string }
  | { op: "add_many"; items: Array<{ id: string; section: string; title: string; position: number }> }
  | { op: "clear_done" };

/** Each person's partner, both ways, for couples of two. */
export function partnersOf(couples: Couple[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of couples) if (c.members.length === 2) { const [a, b] = c.members; out[a] = b; out[b] = a; }
  return out;
}

/** Couples from couple_members rows, as the server reads them. */
export function couplesFromRows(rows: Array<{ couple_id: string; member_id: string }>): Couple[] {
  const by = new Map<string, string[]>();
  for (const r of rows) by.set(r.couple_id, [...(by.get(r.couple_id) ?? []), r.member_id]);
  return [...by.entries()].map(([id, members]) => ({ id, members: members.sort() }));
}

/** Where a phone keeps the trip's couples, so "who pays whom" is the same offline (v20). */
export const couplesKey = (tripId: string) => `couples:${tripId}`;

export const SECTION_MAX = 60;
export const TITLE_MAX = 140;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DAY = "(?:mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)";
// "Day 2 sunday", "Day 3 Monday", "Friday", "Sat", "Day 7"
const HEADER = new RegExp(`^((?:day\\s*\\d+\\s*[,.:]?\\s*(?:${DAY})?)|(?:${DAY}))\\b`, "i");
const cap = (s: string) => s.replace(/\b([a-z])/g, (m) => m.toUpperCase());

/**
 * Turns a pasted list into sections and items. A line that starts with a day ("Friday",
 * "Day 3 Monday") or ends with ":" starts a section; text after a dash on that line becomes its
 * first item ("Saturday - 5am reach"). Other lines are items. Bullets and numbering are dropped.
 */
export function parseCoupleList(text: string): Array<{ section: string; title: string }> {
  const out: Array<{ section: string; title: string }> = [];
  let section = "";
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/^\s*(?:[-*•·]+|\d+[.)])\s*/, "").replace(/\s+/g, " ").trim();
    if (!line) continue;
    if (line.endsWith(":") && line.length <= SECTION_MAX + 1) { section = cap(line.slice(0, -1).trim()); continue; }
    const m = HEADER.exec(line);
    if (m) {
      section = cap(m[1].replace(/\s*[,.:]\s*/g, " ").replace(/\s+/g, " ").trim()).slice(0, SECTION_MAX);
      const rest = line.slice(m[0].length).replace(/^\s*[-–—:,]\s*/, "").trim();
      if (rest) out.push({ section, title: rest.slice(0, TITLE_MAX) });
      continue;
    }
    out.push({ section, title: line.slice(0, TITLE_MAX) });
  }
  return out;
}

/** Sections in the order they first appear, each with its items in order. */
export function groupBySection(items: CoupleItem[]): Array<{ section: string; items: CoupleItem[] }> {
  const sorted = [...items].sort((a, b) => a.position - b.position);
  const groups: Array<{ section: string; items: CoupleItem[] }> = [];
  for (const it of sorted) {
    let g = groups.find((x) => x.section === it.section);
    if (!g) { g = { section: it.section, items: [] }; groups.push(g); }
    g.items.push(it);
  }
  return groups;
}

/** Position for a new item at the end of a section (or the end of the list for a new section). */
export function nextPosition(items: CoupleItem[], section: string): number {
  const inSection = items.filter((i) => i.section === section);
  const max = (xs: CoupleItem[]) => xs.reduce((m, i) => Math.max(m, i.position), -1);
  if (inSection.length === 0) return max(items) + 10;
  // Squeeze in after the section's last item; if there's no gap, go to the end (still grouped by section).
  const last = max(inSection);
  const after = items.filter((i) => i.position > last).reduce((m, i) => Math.min(m, i.position), Infinity);
  return after === Infinity ? last + 10 : after - last > 1 ? last + Math.floor((after - last) / 2) : max(items) + 10;
}

/** Server-side check of a change sent by a phone. null = not acceptable. */
export function cleanChange(v: unknown): CoupleChange | null {
  if (!v || typeof v !== "object") return null;
  const c = v as Record<string, unknown>;
  const str = (x: unknown, max: number) => (typeof x === "string" ? x.trim().slice(0, max) : "");
  const int = (x: unknown) => (typeof x === "number" && Number.isFinite(x) ? Math.max(-1e9, Math.min(1e9, Math.trunc(x))) : 0);
  if (c.op === "save") {
    const title = str(c.title, TITLE_MAX);
    if (typeof c.id !== "string" || !UUID.test(c.id) || !title || typeof c.done !== "boolean") return null;
    return { op: "save", id: c.id, section: str(c.section, SECTION_MAX), title, done: c.done, position: int(c.position) };
  }
  if (c.op === "delete") return typeof c.id === "string" && UUID.test(c.id) ? { op: "delete", id: c.id } : null;
  if (c.op === "clear_done") return { op: "clear_done" };
  if (c.op === "add_many") {
    if (!Array.isArray(c.items) || c.items.length === 0 || c.items.length > 300) return null;
    const items = c.items.map((x) => {
      const i = (x ?? {}) as Record<string, unknown>;
      const title = str(i.title, TITLE_MAX);
      return typeof i.id === "string" && UUID.test(i.id) && title ? { id: i.id, section: str(i.section, SECTION_MAX), title, position: int(i.position) } : null;
    });
    return items.every(Boolean) ? { op: "add_many", items: items as Array<{ id: string; section: string; title: string; position: number }> } : null;
  }
  return null;
}

/** The space as the server sent it, made safe for display. */
export function cleanSpace(v: unknown): CoupleSpace | null {
  const r = (v ?? {}) as Record<string, unknown>;
  if (r.status !== "ok" || typeof r.coupleId !== "string") return null;
  const items = Array.isArray(r.items) ? r.items : [];
  return {
    coupleId: r.coupleId,
    partnerId: typeof r.partnerId === "string" ? r.partnerId : null,
    items: items.flatMap((x) => {
      const i = (x ?? {}) as Record<string, unknown>;
      return typeof i.id === "string" && typeof i.title === "string"
        ? [{ id: i.id, section: typeof i.section === "string" ? i.section : "", title: i.title, done: i.done === true, position: typeof i.position === "number" ? i.position : 0 }]
        : [];
    }),
  };
}
