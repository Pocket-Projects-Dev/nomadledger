import { hostPhone } from "../plan/driver.ts";

/**
 * "Drop documents, the app files them" (F2). Pure: the text of each page (read by Google Vision on
 * the server, never stored) goes in; groups of pages come out, each with what it is and whose it is.
 * Known formats only: the Sri Lanka ETA notice, a SriLankan Airlines e-ticket, an Airbnb
 * confirmation and an Acko travel policy. Anything else is "unknown" and the owner picks with one tap.
 */
export type DocType = "eta" | "ticket" | "airbnb" | "acko" | "unknown";
export type Person = { id: string; displayName: string };
export type Stay = { id: string; title: string; note: string | null };

export type DocGroup = {
  type: DocType;
  pages: number[];            // 1-based, in order
  name: string | null;        // the name as written on the document (not stored anywhere)
  memberId: string | null;    // ETA / ticket: whose
  memberIds: string[];        // Acko: everyone insured
  dob: string | null;         // ETA: YYYY-MM-DD, offered as that person's sign-in date
  stayId: string | null;      // Airbnb: which stay
};

const MARKERS: Array<[Exclude<DocType, "unknown">, RegExp]> = [
  ["eta", /ETA\s+APPROVAL\s+NOTICE|Acknowledge?ment\s+of\s+(?:the\s+)?ETA/i],
  ["ticket", /ELECTRONIC\s+TICKET\s+RECEIPT/i],
  ["acko", /\bACKTR\d{4,}|\bACKO\b|International\s+Travel\s+Insurance/i],
  ["airbnb", /Check-?\s?in\s+Check-?\s?out|\bAirbnb\b/i],
];

export function pageType(text: string): DocType {
  for (const [t, re] of MARKERS) if (re.test(text)) return t;
  return "unknown";
}

const tokens = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").split(/[^a-z]+/).filter((w) => w.length >= 2);
const TITLES = new Set(["mr", "mrs", "ms", "miss", "mstr", "master", "dr", "adt", "chd", "inf"]);

/** "Name: MR. KAARTHIK SUNDAR" → "KAARTHIK SUNDAR". */
export function etaName(text: string): string | null {
  const m = /\bName\s*:\s*(?:(?:MR|MRS|MS|MISS|MASTER|MSTR|DR)\.?\s+)?([A-Z][A-Z .'-]{1,80}?)\s*(?:\n|$|Date|Passport|Nationality|Gender)/im.exec(text);
  return m ? m[1].trim().replace(/\s+/g, " ") : null;
}

/** "Date Of Birth (DD/MM/YYYY): 12/03/1998" → "1998-03-12". */
export function etaDob(text: string): string | null {
  const m = /Date\s+Of\s+Birth\s*(?:\(\s*DD\/MM\/YYYY\s*\))?\s*:?\s*(\d{1,2})\/(\d{1,2})\/(\d{4})/i.exec(text);
  if (!m) return null;
  const [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCDate() !== d || dt.getUTCMonth() !== mo - 1 || y < 1900) return null;
  return dt.toISOString().slice(0, 10);
}

/** "Passenger: Sundar Kaarthik Mr (ADT)" → "Sundar Kaarthik" (surname first; order doesn't matter for matching). */
export function ticketName(text: string): string | null {
  const m = /Passenger\s*:?\s*([A-Za-z][A-Za-z .'-]{1,80}?)\s+(?:Mr|Mrs|Ms|Miss|Mstr|Master|Dr)\.?\b/i.exec(text);
  return m ? m[1].trim().replace(/\s+/g, " ") : null;
}

/**
 * Which person a name on a document belongs to. Every word of the person's name must be a whole word
 * of the document's name, so "HARI VARSHINII" never matches Harish, and "HARSHA" never matches Harish.
 * Several people match: the one with the most words wins; a tie is left unassigned.
 */
export function matchMember<T extends Person>(docName: string | null, people: T[]): T | null {
  if (!docName) return null;
  const doc = new Set(tokens(docName).filter((t) => !TITLES.has(t)));
  const hits = people.filter((p) => { const w = tokens(p.displayName); return w.length > 0 && w.every((t) => doc.has(t)); });
  if (hits.length <= 1) return hits[0] ?? null;
  const size = (p: T) => tokens(p.displayName).length;
  const best = Math.max(...hits.map(size));
  const top = hits.filter((p) => size(p) === best);
  return top.length === 1 ? top[0] : null;
}

/** Everyone whose whole name appears somewhere in the text (Acko: the insured). */
export function membersIn<T extends Person>(text: string, people: T[]): T[] {
  const all = new Set(tokens(text));
  return people.filter((p) => { const w = tokens(p.displayName); return w.length > 0 && w.every((t) => all.has(t)); });
}

const digits = (s: string) => s.replace(/\D/g, "");
const GENERIC = new Set(["the", "and", "rooms", "room", "bedrooms", "bedroom", "villa", "house", "stay", "hotel"]);

/** An Airbnb booking → which stay: the host's phone in the stay's note, else the first words of its name. */
export function matchStay(text: string, stays: Stay[]): Stay | null {
  const phones = new Set((text.match(/\+?\d[\d\s()-]{8,}\d/g) ?? []).map(digits).filter((d) => d.length >= 9).map((d) => d.slice(-9)));
  const byPhone = stays.filter((s) => { const p = hostPhone(s.note); return !!p && phones.has(digits(p).slice(-9)); });
  if (byPhone.length === 1) return byPhone[0];
  const words = new Set(tokens(text));
  const byName = stays.filter((s) => {
    const key = tokens(s.title.replace(/\([^)]*\)/g, " ")).filter((w) => !GENERIC.has(w) && w.length >= 3).slice(0, 2);
    return key.length > 0 && key.every((w) => words.has(w));
  });
  return byName.length === 1 ? byName[0] : null;
}

/** What makes two pages of the same type belong to different documents. */
function keyOf(type: DocType, text: string, people: Person[], stays: Stay[]): string | null {
  if (type === "eta") return etaName(text)?.toLowerCase() ?? null;
  if (type === "ticket") return ticketName(text)?.toLowerCase() ?? null;
  if (type === "airbnb") return matchStay(text, stays)?.id ?? null;
  return null;
}

/** Splits pages into documents. A page without a known header continues the document before it. */
export function classifyPages(pages: string[], people: Person[], stays: Stay[]): DocGroup[] {
  const raw: Array<{ type: DocType; pages: number[]; key: string | null; texts: string[] }> = [];
  pages.forEach((text, i) => {
    const type = pageType(text);
    const key = keyOf(type, text, people, stays);
    const cur = raw[raw.length - 1];
    const continues = cur && (type === "unknown" || (type === cur.type && (key === null || cur.key === null || key === cur.key)));
    if (continues) {
      cur.pages.push(i + 1);
      cur.texts.push(text);
      if (cur.key === null && key !== null) cur.key = key;
    } else {
      raw.push({ type, pages: [i + 1], key, texts: [text] });
    }
  });
  return raw.map((g) => {
    const text = g.texts.join("\n");
    const name = g.type === "eta" ? etaName(text) : g.type === "ticket" ? ticketName(text) : null;
    const who = name ? matchMember(name, people) : null;
    return {
      type: g.type,
      pages: g.pages,
      name,
      memberId: who?.id ?? null,
      memberIds: g.type === "acko" ? membersIn(text, people).map((p) => p.id) : [],
      dob: g.type === "eta" ? etaDob(text) : null,
      stayId: g.type === "airbnb" ? matchStay(text, stays)?.id ?? null : null,
    };
  });
}

/* ---------- where a group goes in the plan ---------- */

export type PlanDoc = { id: string; kind: string; title: string; assigneeIds: string[]; deleted?: boolean };
export type Target =
  | { mode: "replace"; itemId: string; title: string; assigneeIds: string[] }
  | { mode: "create"; title: string; assigneeIds: string[] }
  | { mode: "skip"; why: string };

const firstName = (p: Person | undefined) => p?.displayName.split(/\s+/)[0] ?? "";
export const ACKO_TITLE = "Acko policy (PDF)";

/** The title a document gets, matching the titles used for this trip's documents. */
export function titleFor(g: Pick<DocGroup, "type" | "memberId">, people: Person[]): string | null {
  const who = people.find((p) => p.id === g.memberId);
  if (g.type === "eta") return who ? `Sri Lanka ETA · ${firstName(who)}` : null;
  if (g.type === "ticket") return who ? `Flight ticket · ${firstName(who)}` : null;
  if (g.type === "acko") return ACKO_TITLE;
  return null;
}

/**
 * Where to file a group. Filing again replaces the file on the item with the same title and person,
 * never a second copy. Personal documents (ETA, ticket) open only for that person.
 */
export function targetFor(g: DocGroup, items: PlanDoc[], people: Person[]): Target {
  const live = items.filter((i) => !i.deleted);
  if (g.type === "unknown") return { mode: "skip", why: "Pick what this is" };
  if (g.type === "airbnb") {
    const stay = live.find((i) => i.id === g.stayId && i.kind === "stay");
    return stay ? { mode: "replace", itemId: stay.id, title: stay.title, assigneeIds: stay.assigneeIds } : { mode: "skip", why: "Pick which stay" };
  }
  const title = titleFor(g, people);
  if (!title) return { mode: "skip", why: "Pick whose this is" };
  if (g.type === "acko") {
    const same = live.find((i) => i.kind === "doc" && i.title.toLowerCase() === title.toLowerCase());
    if (same) return { mode: "replace", itemId: same.id, title: same.title, assigneeIds: same.assigneeIds.length ? same.assigneeIds : g.memberIds };
    return { mode: "create", title, assigneeIds: g.memberIds };
  }
  const who = [g.memberId!];
  // Same kind of document for the same person: "Sri Lanka ETA · Hari" and "Sri Lanka ETA · Hari Varshinii" are one.
  const prefix = title.split(" · ")[0].toLowerCase();
  const same = live.find((i) => i.kind === "doc" && i.assigneeIds.length === 1 && i.assigneeIds[0] === g.memberId && i.title.toLowerCase().split(" · ")[0] === prefix)
    ?? live.find((i) => i.kind === "doc" && i.title.toLowerCase() === title.toLowerCase() && (i.assigneeIds.length === 0 || i.assigneeIds.includes(g.memberId!)));
  if (same) return { mode: "replace", itemId: same.id, title: same.title, assigneeIds: who };
  return { mode: "create", title, assigneeIds: who };
}
