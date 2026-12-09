"use client";
/**
 * Plan pieces shared by the owner's Plan tab and friends' pages. No database code in here, so
 * friends' pages stay light: everything comes in as props.
 */
import { useEffect, useState } from "react";
import { BedDouble, CalendarPlus, Check, Download, ExternalLink, FileText, Image as ImageIcon, Lock, MapPin, Navigation, Phone, Route } from "lucide-react";
import { noteParts, phoneIn, stopDates, type TodayInfo } from "@/lib/plan/format";
import { directionsLink, embedReferrer, pinLink, pinOf } from "@/lib/plan/pins";
import { embedFor } from "@/lib/plan/mapconfig";
import { mapsLink } from "@/lib/plan/ids";
import { sizeText } from "@/lib/plan/fileinfo";
import { googleCalendarLink, icsFile, icsFileName, stayEvent, tripEvents, type Stay, type Stop } from "@/lib/plan/calendar";
import { areaRoute } from "@/lib/plan/routes";
import type { Pin } from "@/lib/plan/pins";
import type { LocalPlanItem } from "@/lib/local/types";
import type { DriverLangs } from "@/lib/plan/driver";
import { DriverChip } from "./V14Bits";

export const chip = "btn btn-quiet min-h-0 gap-1.5 bg-card px-3 py-1.5 text-[13px]";

export function useOnline(): boolean {
  const [on, setOn] = useState(true);
  useEffect(() => {
    const sync = () => setOn(navigator.onLine);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => { window.removeEventListener("online", sync); window.removeEventListener("offline", sync); };
  }, []);
  return on;
}

/** A note with phone numbers, emails and links you can tap. */
export function NoteText({ text, className = "" }: { text: string; className?: string }) {
  return (
    <p className={`whitespace-pre-line break-words ${className}`}>
      {noteParts(text).map((p, i) => p.kind === "text"
        ? <span key={i}>{p.text}</span>
        : <a key={i} href={p.href} className="font-medium text-brand underline decoration-[var(--brand-soft)] underline-offset-2"
            {...(p.kind === "url" ? { target: "_blank", rel: "noreferrer" } : {})}>{p.text}</a>)}
    </p>
  );
}

export function TickButton({ checked, label, onClick }: { checked: boolean; label: string; onClick: () => void }) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} aria-label={label} className="-m-2 shrink-0 p-2" onClick={onClick}>
      <span className="tick" aria-hidden>{checked ? <Check size={16} strokeWidth={3} /> : null}</span>
    </button>
  );
}

/** A small Google map of a pinned place. Needs signal; tapping it opens Google Maps (the app, if installed). */
export function MapPreview({ item, label, height = 150, zoom = 16 }: {
  item: Pick<LocalPlanItem, "lat" | "lng" | "title">; label?: string; height?: number; zoom?: number;
}) {
  const online = useOnline();
  const pin = pinOf(item);
  if (!pin) return null;
  const src = embedFor(pin, zoom);
  return (
    <div className="relative mt-2.5 overflow-hidden rounded-xl border border-line bg-card" style={{ height }}>
      {online ? (
        <iframe title={`Map of ${item.title}`} src={src} loading="lazy" referrerPolicy={embedReferrer(src)}
          className="pointer-events-none size-full border-0" tabIndex={-1} aria-hidden />
      ) : (
        <div className="grid size-full place-items-center p-3 text-center text-[13px] text-muted">The map needs signal. Directions still open Google Maps, which works offline if you&apos;ve downloaded the area.</div>
      )}
      <a href={pinLink(pin)} target="_blank" rel="noreferrer" className="absolute inset-0" aria-label={label ?? `Open ${item.title} in Google Maps`} />
    </div>
  );
}

/** Where we're staying: name, address, map, and the buttons you need on arrival. */
export function StayView({ stay, base, showBase, fileHref, downloadHref, onEdit, defaultOpen = false, tripName, driverLangs, translateUrl }: {
  stay: LocalPlanItem; base: LocalPlanItem; showBase?: boolean; fileHref?: string | null; downloadHref?: string | null;
  onEdit?: () => void; defaultOpen?: boolean; tripName?: string;
  /** "Show the driver": translations from the server (friends' pages) or where to ask for them (owner). */
  driverLangs?: DriverLangs | null; translateUrl?: string | null;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [first, ...rest] = (stay.note ?? "").split("\n");
  const phone = phoneIn(stay.note);
  const pin = pinOf(stay);
  const cal = stayEvent(stay, base, tripName);
  const head = (
    <span className="min-w-0">
      <span className="block font-semibold">{stay.title}{showBase ? <span className="font-normal text-muted"> · {base.title}</span> : null}</span>
      {showBase ? <span className="block text-[13px] text-muted">{stopDates(stay)}</span> : null}
      {first ? <span className="block text-[13px] text-muted">{first}</span> : null}
    </span>
  );
  return (
    <div className="mt-3 rounded-xl bg-sunken p-3" data-stay={stay.title}>
      {onEdit ? (
        <button className="flex w-full items-start gap-2.5 text-left" onClick={onEdit} aria-label={`Edit ${stay.title}`}>
          <BedDouble size={18} className="mt-0.5 shrink-0 text-brand" />{head}
        </button>
      ) : <div className="flex items-start gap-2.5"><BedDouble size={18} className="mt-0.5 shrink-0 text-brand" />{head}</div>}
      <MapPreview item={stay} />
      <div className="mt-2.5 flex flex-wrap gap-2">
        <DriverChip stay={stay} langs={driverLangs} translateUrl={translateUrl} />
        {phone ? <a className={chip} href={`tel:${phone}`} aria-label={`Call the host of ${stay.title}`}><Phone size={14} /> Call host</a> : null}
        {pin ? <a className={chip} href={directionsLink(pin)} target="_blank" rel="noreferrer" aria-label={`Directions to ${stay.title}`}><Navigation size={14} /> Directions</a>
          : <a className={chip} href={mapsLink(stay.title, first || base.title)} target="_blank" rel="noreferrer" aria-label={`${stay.title} on the map`}><MapPin size={14} /> Map</a>}
        {stay.url ? <a className={chip} href={stay.url} target="_blank" rel="noreferrer" aria-label="Open the booking"><ExternalLink size={14} /> Booking</a> : null}
        {fileHref ? <a className={chip} href={fileHref} target="_blank" rel="noreferrer" aria-label={`Open ${stay.fileName ?? "the booking file"}`}><FileText size={14} /> Booking PDF</a> : null}
        {cal ? <a className={chip} href={googleCalendarLink(cal)} target="_blank" rel="noreferrer" aria-label={`Add ${stay.title} to Google Calendar`}><CalendarPlus size={14} /> Calendar</a> : null}
        {rest.length ? <button type="button" className={chip} style={{ fontSize: 13 }} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide details" : "Details"}</button> : null}
      </div>
      {open && rest.length ? <NoteText text={rest.join("\n")} className="mt-2.5 text-[13px]" /> : null}
      {open && downloadHref ? <a className="mt-2 inline-flex items-center gap-1.5 text-[13px] text-brand" href={downloadHref}><Download size={13} /> Download {stay.fileName}</a> : null}
    </div>
  );
}

/** An attached file: what it is, and open / download. */
export function FileRow({ item, href, downloadHref, saved }: { item: LocalPlanItem; href: string; downloadHref: string; saved?: boolean }) {
  const isImage = item.fileType?.startsWith("image/");
  return (
    <div className="mt-3 flex items-center gap-3 rounded-xl border border-line bg-sunken p-2.5">
      <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-card text-brand" aria-hidden>
        {isImage ? <ImageIcon size={18} /> : <FileText size={18} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[14px] font-medium">{item.fileName}</span>
        <span className="block text-[12px] text-muted">{item.fileType === "application/pdf" ? "PDF" : "Photo"} · {sizeText(item.fileSize)}{saved ? " · saved on this phone" : ""}</span>
      </span>
      <a className={chip} href={href} target="_blank" rel="noreferrer" aria-label={`View ${item.fileName}`}>View</a>
      <a className="grid size-9 shrink-0 place-items-center rounded-lg border border-line bg-card" href={downloadHref} aria-label={`Download ${item.fileName}`}><Download size={15} /></a>
    </div>
  );
}

export function OnlyBadge({ names }: { names: string[] }) {
  if (!names.length) return null;
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--brand-soft)] px-2 py-0.5 text-[12px] font-semibold text-brand">
      <Lock size={11} /> {names.length > 3 ? `Only ${names.length} people` : `Only ${names.map((n) => (n === "You" ? "you" : n)).join(", ")}`}
    </span>
  );
}

/** The card at the top: a countdown before the trip; during it, today's day, tonight's stay, moving days. */
export function TodayCard({ info, tripName, stayOf, extra, routeHref }: {
  info: TodayInfo; tripName: string; stayOf: (stopId: string) => LocalPlanItem | undefined; extra?: React.ReactNode; routeHref?: string | null;
}) {
  if (!info || info.phase === "after") return null;
  const quick = (stay: LocalPlanItem | undefined) => {
    if (!stay) return null;
    const pin = pinOf(stay);
    const phone = phoneIn(stay.note);
    return (
      <div className="mt-2 flex flex-wrap gap-2">
        {pin ? <a className={chip} href={directionsLink(pin)} target="_blank" rel="noreferrer" aria-label={`Directions to ${stay.title}`}><Navigation size={14} /> Directions</a> : null}
        {phone ? <a className={chip} href={`tel:${phone}`}><Phone size={14} /> Call host</a> : null}
      </div>
    );
  };
  if (info.phase === "before") {
    const stay = stayOf(info.first.id);
    return (
      <section className="card overflow-hidden p-0" aria-label="Countdown">
        <div className="bg-[var(--brand)] px-4 py-3 text-[var(--on-brand)]">
          <p className="display text-[22px] font-bold leading-tight">{info.days === 1 ? "Tomorrow!" : `${info.days} days to go`}</p>
          <p className="text-[13px] opacity-90">{tripName} starts {stopDates({ startsOn: info.first.startsOn, endsOn: null })} in {info.first.title}</p>
        </div>
        <div className="p-4">
          {extra}
          {stay ? <p className="mt-2 text-[14px]">First night: <span className="font-semibold">{stay.title}</span></p> : null}
          {quick(stay)}
          {routeHref ? <a className="mt-3 inline-flex items-center gap-1.5 text-[14px] font-semibold text-brand" href={routeHref} target="_blank" rel="noreferrer"><Route size={15} /> The whole route in Google Maps</a> : null}
        </div>
      </section>
    );
  }
  const tonight = info.tonight ? stayOf(info.tonight.id) : undefined;
  const next = info.moving ? stayOf(info.moving.to.id) : undefined;
  return (
    <section className="card overflow-hidden p-0" aria-label="Today">
      <div className="bg-[var(--brand)] px-4 py-3 text-[var(--on-brand)]">
        <p className="text-[13px] font-semibold uppercase tracking-wide opacity-90">Day {info.day} of {info.of}</p>
        <p className="display text-[22px] font-bold leading-tight">
          {info.moving ? `Moving day: ${info.moving.from.title} → ${info.moving.to.title}` : info.tonight ? `Today in ${info.tonight.title}` : "Heading home today"}
        </p>
      </div>
      <div className="p-4">
        {info.moving ? <p className="text-[14px]">Check out, then on to <span className="font-semibold">{next?.title ?? info.moving.to.title}</span>.</p>
          : tonight ? <p className="text-[14px]">Tonight: <span className="font-semibold">{tonight.title}</span></p>
          : <p className="text-[14px]">Last day. Check out on time, and safe travels.</p>}
        {quick(info.moving ? next : tonight)}
        {extra}
      </div>
    </section>
  );
}

/** "Route" for one area: Google Maps directions from the stay through its pinned places, nearest first. */
export function AreaRouteLink({ stay, places, className = "" }: { stay: Pin | null; places: Pin[]; className?: string }) {
  const r = places.length ? areaRoute(stay, places) : null;
  if (!r) return null;
  return (
    <a className={`inline-flex items-center gap-1 text-[13px] font-semibold text-brand ${className}`} href={r.href} target="_blank" rel="noreferrer"
      aria-label={`Route through ${r.stops} place${r.stops === 1 ? "" : "s"} in Google Maps`}>
      <Route size={13} /> Route{stay ? " from the stay" : ""} · {r.stops} place{r.stops === 1 ? "" : "s"}{r.left ? ` (first ${r.stops})` : ""}
    </a>
  );
}

/** The whole itinerary as a calendar file: stays with check-in/out times, stops without a stay as all-day. */
export function TripCalendarButton({ tripName, stops, stayOf, save }: {
  tripName: string; stops: Stop[]; stayOf: (id: string) => Stay | undefined; save: (name: string, text: string, mime: string) => Promise<void>;
}) {
  const events = tripEvents(stops, stayOf, tripName);
  if (!events.length) return null;
  return (
    <button type="button" className="btn btn-quiet w-full" onClick={() => void save(icsFileName(tripName), icsFile(events, tripName), "text/calendar")}>
      <CalendarPlus size={16} /> Add the trip to your calendar
    </button>
  );
}
