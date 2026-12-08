import type { LocalPlanItem } from "../local/types.ts";

/**
 * The itinerary as calendar events: one per stay (check-in to check-out), and one per stop with no stay.
 * Two outputs from the same events: a Google Calendar "add event" link (no Google access needed),
 * and a .ics file with the whole trip (opens in Apple Calendar, Google Calendar, Outlook).
 * Times are local "floating" times: 2 PM means 2 PM wherever the phone is.
 */
export type Stay = Pick<LocalPlanItem, "id" | "title" | "note" | "startsOn" | "endsOn" | "lat" | "lng">;
export type Stop = Pick<LocalPlanItem, "id" | "title" | "startsOn" | "endsOn">;
type When = { date: string; time?: string };
export type CalEvent = { uid: string; title: string; start: When; end: When; location: string | null; details: string };

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** "check-in 2:00 PM … check-out 11 AM" (or 24-hour "14:00") → { checkIn: "14:00", checkOut: "11:00" }. */
export function stayTimes(note: string | null | undefined): { checkIn: string | null; checkOut: string | null } {
  const find = (word: string): string | null => {
    const m = new RegExp(`check[\\s-]?${word}\\b[^0-9\\n]{0,14}(\\d{1,2})(?:[:.](\\d{2}))?\\s*(a\\.?m\\.?|p\\.?m\\.?)?`, "i").exec(note ?? "");
    if (!m) return null;
    let h = Number(m[1]);
    const min = Number(m[2] ?? "0");
    const ampm = m[3]?.toLowerCase().replace(/\./g, "");
    if (!ampm && m[2] === undefined) return null; // a bare number isn't a time
    if (ampm === "pm" && h < 12) h += 12;
    if (ampm === "am" && h === 12) h = 0;
    if (h > 23 || min > 59) return null;
    return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
  };
  return { checkIn: find("in"), checkOut: find("out") };
}

/** The stay's first note line when it reads like an address (the plan import puts the address there). */
function addressOf(stay: Stay): string | null {
  const first = (stay.note ?? "").split("\n")[0]?.trim();
  if (!first || /check[\s-]?(in|out)|confirmation|host:/i.test(first)) return null;
  return first.slice(0, 200);
}

export function stayEvent(stay: Stay, stop: Stop, tripName?: string): CalEvent | null {
  const startDate = stay.startsOn ?? stop.startsOn;
  if (!startDate || !DATE.test(startDate)) return null;
  const endDate = stay.endsOn && DATE.test(stay.endsOn) && stay.endsOn >= startDate ? stay.endsOn : stop.endsOn && DATE.test(stop.endsOn) && stop.endsOn >= startDate ? stop.endsOn : startDate;
  const { checkIn, checkOut } = stayTimes(stay.note);
  const timed = !!checkIn && !!checkOut && (endDate > startDate || (checkOut ?? "") > (checkIn ?? ""));
  const address = addressOf(stay);
  const pin = stay.lat != null && stay.lng != null ? `${stay.lat},${stay.lng}` : null;
  const details = [
    stay.note?.trim() || null,
    pin ? `Map: https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(pin)}` : null,
    tripName ? `Trip: ${tripName} (NomadLedger)` : null,
  ].filter(Boolean).join("\n\n");
  return {
    uid: `stay-${stay.id}`,
    title: `${stay.title} · ${stop.title}`,
    start: timed ? { date: startDate, time: checkIn! } : { date: startDate },
    // All-day ends are exclusive, so check-out day is included by ending the day after.
    end: timed ? { date: endDate, time: checkOut! } : { date: addDays(endDate, 1) },
    location: address ? `${stay.title}, ${address}` : pin ?? stay.title,
    details,
  };
}

export function stopEvent(stop: Stop, tripName?: string): CalEvent | null {
  if (!stop.startsOn || !DATE.test(stop.startsOn)) return null;
  const end = stop.endsOn && DATE.test(stop.endsOn) && stop.endsOn >= stop.startsOn ? stop.endsOn : stop.startsOn;
  return {
    uid: `stop-${stop.id}`,
    title: tripName ? `${stop.title} · ${tripName}` : stop.title,
    start: { date: stop.startsOn },
    end: { date: addDays(end, 1) },
    location: stop.title,
    details: tripName ? `Trip: ${tripName} (NomadLedger)` : "",
  };
}

/** One event per stay; a stop without a stay gets an all-day event of its own. In trip order. */
export function tripEvents(stops: Stop[], stayOf: (stopId: string) => Stay | undefined, tripName?: string): CalEvent[] {
  return stops.flatMap((b) => {
    const s = stayOf(b.id);
    const e = s ? stayEvent(s, b, tripName) : stopEvent(b, tripName);
    return e ? [e] : [];
  });
}

const compact = (w: When) => w.date.replace(/-/g, "") + (w.time ? `T${w.time.replace(":", "")}00` : "");

/** Opens Google Calendar with the event filled in; one tap to save. */
export function googleCalendarLink(e: CalEvent): string {
  const q = new URLSearchParams({ action: "TEMPLATE", text: e.title, dates: `${compact(e.start)}/${compact(e.end)}`, details: e.details.slice(0, 1500) });
  if (e.location) q.set("location", e.location);
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

/** RFC 5545 text: backslash, semicolon, comma and newlines escaped. */
export const icsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** Lines longer than 75 bytes continue on the next line after a space (never splitting a character). */
export function foldLine(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    const limit = out.length === 0 ? 75 : 74; // continuation lines start with a space
    if (bytes + n > limit) { out.push(cur); cur = ""; bytes = 0; }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}

export function icsFile(events: CalEvent[], calName: string, now: Date = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const when = (key: string, w: When) => (w.time ? `${key}:${compact(w)}` : `${key};VALUE=DATE:${compact(w)}`);
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//NomadLedger//Trip plan//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${icsText(calName)}`];
  for (const e of events) {
    lines.push("BEGIN:VEVENT", `UID:${e.uid}@nomadledger`, `DTSTAMP:${stamp}`, when("DTSTART", e.start), when("DTEND", e.end), `SUMMARY:${icsText(e.title)}`);
    if (e.location) lines.push(`LOCATION:${icsText(e.location)}`);
    if (e.details) lines.push(`DESCRIPTION:${icsText(e.details)}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}

export function icsFileName(tripName: string): string {
  return `${tripName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "trip"}-itinerary.ics`;
}
