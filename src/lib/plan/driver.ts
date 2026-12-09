import { phoneIn } from "./format.ts";
import { pinLink, pinOf } from "./pins.ts";

/**
 * "Show the driver" card (F3): a stay's address in big Sinhala and Tamil, plus Call host and the map.
 * Pure helpers, shared by the owner's app, friends' pages and tests.
 */

/** The address is the first line of a stay's note (how plan import stores it), unless that line is booking details. */
export function stayAddress(note: string | null | undefined): string | null {
  const first = (note ?? "").split("\n")[0]?.trim();
  if (!first || /check[\s-]?(in|out)|confirmation|host:/i.test(first)) return null;
  return first.slice(0, 200);
}

/** What gets translated: no notes in brackets ("(exact spot on the map)"), tidy spaces. */
export function addressForTranslation(address: string | null | undefined): string | null {
  const a = (address ?? "").replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").replace(/\s+,/g, ",").replace(/^[\s,·-]+|[\s,·-]+$/g, "").trim();
  return a ? a.slice(0, 300) : null;
}

/** The host's number: from a "Host: … · +94 …" line first, else the first number in the note. */
export function hostPhone(note: string | null | undefined): string | null {
  const line = (note ?? "").split("\n").find((l) => /^\s*host\b/i.test(l));
  return phoneIn(line) ?? phoneIn(note);
}

/** "+94779811064" → "+94 77 981 1064" for reading out; anything else unchanged. */
export function prettyPhone(p: string): string {
  const m = /^\+94(\d{2})(\d{3})(\d{4})$/.exec(p);
  return m ? `+94 ${m[1]} ${m[2]} ${m[3]}` : p;
}

/** Google Maps for the stay: its pin when it has one, else a search for its name and address. */
export function stayMapsHref(stay: { title: string; lat?: number | null; lng?: number | null; url?: string | null }, address: string | null): string {
  const pin = pinOf(stay);
  if (pin) return pinLink(pin);
  const q = [stay.title, address].filter(Boolean).join(", ");
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}

export type DriverLangs = { si?: string | null; ta?: string | null };
export const LANGS = ["si", "ta"] as const;
export type Lang = (typeof LANGS)[number];
