"use client";
/**
 * Trip search and the pin map (drawn on the phone, so it works offline; tap a pin for its Google map when online), shared by the owner's Plan tab and friends' pages.
 * No database code: everything arrives as props.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Crosshair, ExternalLink, LocateFixed, MapPin, Navigation, Plus, Search, X } from "lucide-react";
import { searchPlan, type SearchHit } from "@/lib/plan/search";
import { compass, distanceKm, fitProjection, kmText, scaleBar, type LatLng } from "@/lib/plan/geo";
import { directionsLink, pinLink, pinOf } from "@/lib/plan/pins";
import type { PlaceResult } from "@/lib/plan/places";
import type { LocalPlanItem } from "@/lib/local/types";
import { MapPreview, chip, useOnline } from "./PlanBits";

/* ------------------------------------------------------------ where am I */

export function useMyPosition(): { me: LatLng | null; asking: boolean; error: string | null; start: () => void } {
  const [me, setMe] = useState<LatLng | null>(null);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const watch = useRef<number | null>(null);
  useEffect(() => () => { if (watch.current !== null) navigator.geolocation.clearWatch(watch.current); }, []);
  function start() {
    if (!("geolocation" in navigator)) { setError("This phone can't share its location."); return; }
    if (watch.current !== null) return;
    setAsking(true); setError(null);
    // GPS works with no data signal; this never needs the internet.
    watch.current = navigator.geolocation.watchPosition(
      (p) => { setMe({ lat: p.coords.latitude, lng: p.coords.longitude }); setAsking(false); },
      (e) => { setAsking(false); setError(e.code === e.PERMISSION_DENIED ? "Location is off for this site. Allow it in the browser's settings." : "Couldn't find your location yet. Try outdoors."); if (watch.current !== null) navigator.geolocation.clearWatch(watch.current); watch.current = null; },
      { enableHighAccuracy: true, maximumAge: 15000, timeout: 20000 },
    );
  }
  return { me, asking, error, start };
}

/* ------------------------------------------------------------ search */

const nearestStop = (p: LatLng, stops: LocalPlanItem[], stayOf: (id: string) => LocalPlanItem | undefined) => {
  let best: { id: string; d: number } | null = null;
  for (const s of stops) {
    const pin = pinOf(stayOf(s.id) ?? s);
    if (!pin) continue;
    const d = distanceKm(p, pin);
    if (!best || d < best.d) best = { id: s.id, d };
  }
  return best && best.d < 60 ? best.id : null;
};

export function PlanSearch({ open, onClose, items, stops, stayOf, placesUrl, near, onAdd, onOpenItem, canAdd }: {
  open: boolean; onClose: () => void; items: LocalPlanItem[]; stops: LocalPlanItem[]; stayOf: (id: string) => LocalPlanItem | undefined;
  placesUrl: string; near: LatLng | null; canAdd: boolean;
  onAdd: (r: PlaceResult, stopId: string | null) => Promise<void> | void; onOpenItem?: (item: LocalPlanItem) => void;
}) {
  const [q, setQ] = useState("");
  const [found, setFound] = useState<PlaceResult[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const online = useOnline();
  const input = useRef<HTMLInputElement>(null);
  const hits: SearchHit[] = useMemo(() => searchPlan(items, q), [items, q]);
  useEffect(() => {
    if (!open) return;
    setFound(null); setErr(null); setAdded(new Set());
    setTimeout(() => input.current?.focus(), 50);
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;

  async function findPlaces() {
    const t = q.trim();
    if (t.length < 2) return;
    setBusy(true); setErr(null);
    try {
      const u = new URL(placesUrl, location.origin);
      u.searchParams.set("q", t);
      if (near) { u.searchParams.set("lat", String(near.lat)); u.searchParams.set("lng", String(near.lng)); }
      const r = await fetch(u, { cache: "no-store" });
      const j = (await r.json()) as { results?: PlaceResult[]; error?: string };
      if (j.results) setFound(j.results); else { setFound(null); setErr(j.error ?? "Map search didn't answer."); }
    } catch { setErr("No signal for map search. Your trip's own results above still work."); }
    setBusy(false);
  }
  const googleQuery = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q.trim())}`;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[var(--surface)]" role="dialog" aria-modal="true" aria-label="Search">
      <form className="flex items-center gap-2 border-b border-line p-3" onSubmit={(e) => { e.preventDefault(); void findPlaces(); }}>
        <Search size={18} className="shrink-0 text-muted" aria-hidden />
        <input ref={input} className="field min-w-0 flex-1" type="search" value={q} onChange={(e) => { setQ(e.target.value); setFound(null); setErr(null); }}
          placeholder="Places, stays, notes, or anywhere" aria-label="Search the trip or find a place" enterKeyHint="search" maxLength={100} />
        <button type="button" className="grid size-10 shrink-0 place-items-center rounded-xl border border-line" onClick={onClose} aria-label="Close search"><X size={18} /></button>
      </form>
      <div className="flex-1 overflow-y-auto p-3 pb-10">
        {!q.trim() ? (
          <p className="p-2 text-[14px] text-muted">Search everything in the trip, even with no signal: places, stays, booking codes, phone numbers, packing. With signal, find any place on the map and add it.</p>
        ) : (
          <>
            <p className="px-1 pb-1 text-[12px] font-semibold uppercase tracking-wide text-muted">In this trip</p>
            {hits.length ? (
              <ul className="card divide-y divide-[var(--border)]" aria-label="Results in this trip">
                {hits.map((h) => {
                  const pin = pinOf(h.item);
                  return (
                    <li key={h.item.id} className="flex items-center gap-3 px-3 py-2.5">
                      <button className="min-w-0 flex-1 text-left" onClick={() => { if (onOpenItem) { onOpenItem(h.item); onClose(); } }} disabled={!onOpenItem}>
                        <span className="block font-medium">{h.item.title}</span>
                        <span className="block text-[12px] text-muted">{h.label}{h.where ? ` · ${h.where}` : ""}</span>
                      </button>
                      {pin ? <a className={chip} href={directionsLink(pin)} target="_blank" rel="noreferrer" aria-label={`Directions to ${h.item.title}`}><Navigation size={14} /></a> : null}
                      {pin ? <a className={chip} href={pinLink(pin)} target="_blank" rel="noreferrer" aria-label={`${h.item.title} on the map`}><MapPin size={14} /></a> : null}
                    </li>
                  );
                })}
              </ul>
            ) : <p className="card p-3 text-[14px] text-muted">Nothing in the trip matches &quot;{q.trim()}&quot;.</p>}

            <p className="px-1 pb-1 pt-5 text-[12px] font-semibold uppercase tracking-wide text-muted">On the map</p>
            {found === null ? (
              <div className="grid gap-2">
                <button className="btn btn-primary" disabled={!online || busy || q.trim().length < 2} onClick={() => void findPlaces()}>
                  <Search size={16} /> {busy ? "Searching…" : `Find "${q.trim()}" on the map`}
                </button>
                {!online ? <p className="text-[13px] text-muted">Map search needs signal.</p> : null}
                {err ? <p className="text-[13px] text-owe" role="alert">{err}</p> : null}
              </div>
            ) : found.length ? (
              <ul className="space-y-2" aria-label="Places on the map">
                {found.map((r) => {
                  const k = `${r.lat},${r.lng}`;
                  const stopId = nearestStop(r, stops, stayOf);
                  const from = near ? `${kmText(distanceKm(near, r))} ${compass(near, r)} of ${stopId ? stops.find((s) => s.id === stopId)?.title ?? "the stay" : "the stay"}` : null;
                  return (
                    <li key={k} className="card p-3">
                      <p className="font-semibold">{r.name}</p>
                      <p className="text-[12px] text-muted">{[r.kind, r.address].filter(Boolean).join(" · ")}</p>
                      {from ? <p className="text-[12px] text-muted">{from}</p> : null}
                      <div className="mt-2 flex flex-wrap gap-2">
                        <a className={chip} href={pinLink(r)} target="_blank" rel="noreferrer"><MapPin size={14} /> Map</a>
                        <a className={chip} href={directionsLink(r)} target="_blank" rel="noreferrer"><Navigation size={14} /> Directions</a>
                        {canAdd ? (
                          <button className={chip} style={{ fontSize: 13 }} disabled={added.has(k)} onClick={() => void Promise.resolve(onAdd(r, stopId)).then(() => setAdded((s) => new Set(s).add(k)))}>
                            <Plus size={14} /> {added.has(k) ? "Added" : `Add to ${stopId ? stops.find((s) => s.id === stopId)?.title : "ideas"}`}
                          </button>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : <p className="card p-3 text-[14px] text-muted">The map has nothing for &quot;{q.trim()}&quot;. Try fewer words, or Google Maps below.</p>}
            <a className="btn btn-quiet mt-3 w-full" href={googleQuery} target="_blank" rel="noreferrer"><ExternalLink size={15} /> Search Google Maps for &quot;{q.trim()}&quot;</a>
            <p className="mt-2 px-1 text-[11px] text-muted">Place search: © OpenStreetMap contributors. Maps and directions: Google.</p>
          </>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ offline pin map */

type Dot = { item: LocalPlanItem; pin: LatLng; stay: boolean; stopId: string | null };

export function PinMap({ items, stops, stayOf, stopFirst }: {
  items: LocalPlanItem[]; stops: LocalPlanItem[]; stayOf: (id: string) => LocalPlanItem | undefined; stopFirst?: string | null;
}) {
  const [focus, setFocus] = useState<string | "all">(stopFirst ?? "all");
  const [sel, setSel] = useState<string | null>(null);
  const { me, asking, error, start } = useMyPosition();
  const online = useOnline();
  const W = 340, H = 300;
  const dots: Dot[] = useMemo(() => items.filter((i) => !i.deleted && (i.kind === "stay" || i.kind === "place" || i.kind === "idea"))
    .flatMap((i) => { const pin = pinOf(i); return pin ? [{ item: i, pin, stay: i.kind === "stay", stopId: i.parentId }] : []; }), [items]);
  const shown = focus === "all" ? dots : dots.filter((d) => d.stopId === focus);
  const pts = [...shown.map((d) => d.pin), ...(me && shown.length && Math.min(...shown.map((d) => distanceKm(me, d.pin))) < 30 ? [me] : [])];
  const proj = fitProjection(pts.length ? pts : [{ lat: 0, lng: 0 }], W, H);
  const bar = scaleBar(proj.kmPerPx);
  const selected = shown.find((d) => d.item.id === sel) ?? null;
  const unpinned = items.filter((i) => !i.deleted && (i.kind === "place" || i.kind === "idea") && !pinOf(i)).length;
  const byDistance = me ? [...shown].sort((a, b) => distanceKm(me, a.pin) - distanceKm(me, b.pin)).slice(0, 8) : [];

  if (!dots.length) {
    return (
      <div className="card p-4 text-[14px]">
        <p className="font-semibold">No pins yet</p>
        <p className="mt-1 text-muted">Pin your stays (edit a stay, paste its Google Maps link) and they appear here, even with no signal.</p>
      </div>
    );
  }
  return (
    <section className="card p-3" aria-label="Offline map">
      <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-2">
        <button className="chip shrink-0" aria-pressed={focus === "all"} onClick={() => { setFocus("all"); setSel(null); }}>Whole trip</button>
        {stops.filter((s) => dots.some((d) => d.stopId === s.id)).map((s) => (
          <button key={s.id} className="chip shrink-0" aria-pressed={focus === s.id} onClick={() => { setFocus(s.id); setSel(null); }}>{s.title}</button>
        ))}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded-xl border border-line bg-sunken" role="img" aria-label={`Map of ${shown.length} pinned places${me ? " and you" : ""}`}>
        <defs>
          <pattern id="nl-grid" width="34" height="34" patternUnits="userSpaceOnUse"><path d="M34 0H0V34" fill="none" stroke="var(--border)" strokeWidth="0.6" /></pattern>
        </defs>
        <rect width={W} height={H} fill="url(#nl-grid)" />
        <g transform={`translate(${W - 22} 22)`} aria-hidden><path d="M0 -12 L5 4 L0 1 L-5 4 Z" fill="var(--ink)" /><text y="16" textAnchor="middle" fontSize="9" fill="var(--muted)">N</text></g>
        <g transform={`translate(${W - 14} ${H - 14})`} aria-hidden fontSize="9" fill="var(--muted)">
          <rect x="-76" y="-7" width="8" height="8" rx="2" fill="var(--brand)" /><text x="-65" y="0">Stay</text>
          <circle cx="-34" cy="-3" r="4" fill="var(--accent)" /><text x="-27" y="0">Place</text>
        </g>
        <g transform={`translate(14 ${H - 14})`} aria-hidden>
          <line x1="0" x2={bar.px} y1="0" y2="0" stroke="var(--ink)" strokeWidth="2" />
          <text x={bar.px / 2} y="-5" textAnchor="middle" fontSize="9" fill="var(--muted)">{kmText(bar.km)}</text>
        </g>
        {[...shown].sort((a, b) => Number(a.stay) - Number(b.stay) || Number(a.item.id === sel) - Number(b.item.id === sel)).map((d) => {
          const x = proj.x(d.pin), y = proj.y(d.pin);
          const left = x > W * 0.6; // labels on the right half go to the left of the pin, so they aren't cut off
          const on = sel === d.item.id;
          return (
            <g key={d.item.id} onClick={() => setSel(on ? null : d.item.id)} style={{ cursor: "pointer" }} role="button" aria-label={d.item.title}>
              <circle cx={x} cy={y} r={14} fill="transparent" />
              {d.stay
                ? <rect x={x - 7} y={y - 7} width={14} height={14} rx={3} fill="var(--brand)" stroke="var(--card)" strokeWidth={on ? 3 : 2} />
                : <circle cx={x} cy={y} r={on ? 7 : 5.5} fill="var(--accent)" stroke="var(--card)" strokeWidth="2" />}
              {d.stay || on || focus !== "all" ? (
                <text x={left ? x - 10 : x + 10} y={y + 4} textAnchor={left ? "end" : "start"} fontSize="10.5" fontWeight={d.stay ? 700 : 500} fill="var(--ink)" stroke="var(--sunken)" strokeWidth="3" paintOrder="stroke">
                  {d.item.title.replace(/\s*\(.*\)$/, "").slice(0, 26)}
                </text>
              ) : null}
            </g>
          );
        })}
        {me && pts.includes(me) ? (
          <g aria-label="You are here">
            <circle cx={proj.x(me)} cy={proj.y(me)} r="12" fill="#2f80ed" opacity="0.2"><animate attributeName="r" values="8;16;8" dur="2.4s" repeatCount="indefinite" /></circle>
            <circle cx={proj.x(me)} cy={proj.y(me)} r="6" fill="#2f80ed" stroke="#fff" strokeWidth="2" />
          </g>
        ) : null}
      </svg>

      {selected ? (
        <div className="mt-2 flex items-center gap-2 rounded-xl border border-line p-2.5">
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">{selected.item.title}</span>
            <span className="block text-[12px] text-muted">{selected.stay ? "Stay" : "Place"}{me ? ` · ${kmText(distanceKm(me, selected.pin))} ${compass(me, selected.pin)} of you` : ""}</span>
          </span>
          <a className={chip} href={directionsLink(selected.pin)} target="_blank" rel="noreferrer"><Navigation size={14} /> Go</a>
        </div>
      ) : null}
      {/* With signal, the pin you tapped on a real Google street map. Offline, the drawing above is the map. */}
      {selected && online ? <MapPreview key={selected.item.id} item={selected.item} height={190} zoom={selected.stay ? 15 : 16} /> : null}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button className={chip} style={{ fontSize: 13 }} onClick={start} disabled={asking}>
          {me ? <><LocateFixed size={14} /> Showing you</> : <><Crosshair size={14} /> {asking ? "Finding you…" : "Show where I am"}</>}
        </button>
        <span className="text-[12px] text-muted">Works with no signal (GPS).</span>
      </div>
      {error ? <p className="mt-1 text-[13px] text-owe">{error}</p> : null}
      {me && byDistance.length ? (
        <ul className="mt-3 divide-y divide-[var(--border)]" aria-label="Nearest to you">
          {byDistance.map((d) => (
            <li key={d.item.id} className="flex items-center gap-2 py-2 text-[14px]">
              <span className="min-w-0 flex-1 truncate">{d.item.title}</span>
              <span className="shrink-0 text-[13px] text-muted">{kmText(distanceKm(me, d.pin))} {compass(me, d.pin)}</span>
              <a className="shrink-0 text-[13px] font-semibold text-brand" href={directionsLink(d.pin)} target="_blank" rel="noreferrer">Go</a>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="mt-3 text-[12px] text-muted">
        {unpinned ? `${unpinned} places have no pin yet. ` : ""}For street maps with no signal, download the area in the Google Maps app before you go: your profile picture → Offline maps → Select your own map.
      </p>
    </section>
  );
}
