/**
 * Map pins: read a location out of whatever people paste (a Google Maps link in any of its shapes,
 * "6.89, 79.88", or 5°57'00.1"N 80°27'10.9"E), and build links back to Google Maps.
 */
export type Pin = { lat: number; lng: number };

const ok = (lat: number, lng: number): Pin | null =>
  Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0)
    ? { lat: Math.round(lat * 1e7) / 1e7, lng: Math.round(lng * 1e7) / 1e7 }
    : null;

const NUM = String.raw`(-?\d{1,3}(?:\.\d+)?)`;

function dms(text: string): Pin | null {
  // 5°57'00.1"N 80°27'10.9"E  (also with ′ ″ or spaces)
  const part = String.raw`(\d{1,3})\s*°\s*(\d{1,2})\s*['′]\s*(\d{1,2}(?:\.\d+)?)\s*(?:"|″|'')?\s*([NSEW])`;
  const m = new RegExp(`${part}[\\s,+]*${part}`, "i").exec(text);
  if (!m) return null;
  const val = (d: string, mi: string, se: string, h: string) => (Number(d) + Number(mi) / 60 + Number(se) / 3600) * (/[SW]/i.test(h) ? -1 : 1);
  const a = val(m[1], m[2], m[3], m[4]);
  const b = val(m[5], m[6], m[7], m[8]);
  return /[NS]/i.test(m[4]) ? ok(a, b) : ok(b, a);
}

/** Finds a pin in pasted text, or null. Short links (maps.app.goo.gl) need resolving first. */
export function parsePin(input: string | null | undefined): Pin | null {
  if (!input) return null;
  let text = input.trim();
  try { text = decodeURIComponent(text.replace(/\+/g, " ")); } catch { /* keep as typed */ }
  // The place's own position beats the map's centre (@…), so check !3d…!4d… first.
  const exact = /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/.exec(text);
  if (exact) return ok(Number(exact[1]), Number(exact[2]));
  const param = new RegExp(`[?&](?:query|q|ll|destination|daddr|center|sll)=${NUM}\\s*,\\s*${NUM}`).exec(text);
  if (param) return ok(Number(param[1]), Number(param[2]));
  const fromDms = dms(text);
  if (fromDms) return fromDms;
  const at = new RegExp(`@${NUM},${NUM}`).exec(text);
  if (at) return ok(Number(at[1]), Number(at[2]));
  const plain = new RegExp(`^${NUM}\\s*,\\s*${NUM}$`).exec(text);
  if (plain) return ok(Number(plain[1]), Number(plain[2]));
  return null;
}

/** A short share link that has to be followed to find the pin. */
export const isShortMapLink = (text: string) => /^https:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps)\//i.test(text.trim());

export const pinText = (p: Pin) => `${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}`;
export const pinLink = (p: Pin) => `https://www.google.com/maps/search/?api=1&query=${p.lat}%2C${p.lng}`;
/** Turn-by-turn from wherever you are. */
export const directionsLink = (p: Pin) => `https://www.google.com/maps/dir/?api=1&destination=${p.lat}%2C${p.lng}`;
/** One route through every stay, in order. */
export function routeLink(pins: Pin[]): string | null {
  if (pins.length < 2) return null;
  const at = (p: Pin) => `${p.lat}%2C${p.lng}`;
  const mid = pins.slice(1, -1).map(at).join("%7C");
  return `https://www.google.com/maps/dir/?api=1&origin=${at(pins[0])}&destination=${at(pins[pins.length - 1])}${mid ? `&waypoints=${mid}` : ""}&travelmode=driving`;
}
/** Which map draws the small previews. Google unless NEXT_PUBLIC_MAP_PROVIDER=osm is set (the emergency switch). */
export type EmbedOpts = { key?: string | null; provider?: "google" | "osm"; zoom?: number };

const zoomOf = (z: number | undefined) => Math.min(21, Math.max(3, Math.round(z ?? 16)));

/**
 * A small map with a marker. Online only: Google's terms forbid keeping its maps for offline use.
 * - With a key: the official Maps Embed API (free, documented).
 * - Without one: Google's keyless embed (works today, undocumented, could stop one day).
 * - provider "osm": OpenStreetMap, if Google's keyless embed ever breaks and there's no key.
 */
export function embedLink(p: Pin, opts: EmbedOpts = {}): string {
  const zoom = zoomOf(opts.zoom);
  if (opts.provider === "osm") return osmEmbedLink(p, 0.006 * 2 ** (16 - zoom));
  const at = `${p.lat}%2C${p.lng}`;
  const key = opts.key?.trim();
  if (key) return `https://www.google.com/maps/embed/v1/place?key=${encodeURIComponent(key)}&q=${at}&zoom=${zoom}`;
  return `https://maps.google.com/maps?q=${at}&z=${zoom}&output=embed`;
}

/**
 * How much of our address the map may see. A key restricted to our website only works if Google is
 * told which site is asking, so keyed maps get the bare origin (never the path: friends' links carry
 * their share token there). Keyless and OpenStreetMap maps get nothing.
 */
export const embedReferrer = (src: string): "strict-origin" | "no-referrer" =>
  src.startsWith("https://www.google.com/maps/embed/v1/") ? "strict-origin" : "no-referrer";

/** OpenStreetMap: no key, no tracking cookies. Kept as the fallback. */
export function osmEmbedLink(p: Pin, span = 0.006): string {
  const b = [p.lng - span, p.lat - span * 0.7, p.lng + span, p.lat + span * 0.7].map((n) => n.toFixed(6)).join("%2C");
  return `https://www.openstreetmap.org/export/embed.html?bbox=${b}&layer=mapnik&marker=${p.lat}%2C${p.lng}`;
}
export const pinOf = (x: { lat?: number | null; lng?: number | null }): Pin | null =>
  x.lat != null && x.lng != null ? { lat: x.lat, lng: x.lng } : null;
