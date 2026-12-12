"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { CoupleSpaceView, useAccountCouples } from "./Couples";
import { useTripRole } from "./TripRole";
import { isRealOwner } from "./TripRole";
import { Search as SearchIcon, BedDouble, CloudDownload, ExternalLink, FileText, FilePlus2, Lightbulb, MapPin, Paperclip, Pencil, Plus, Route, Upload, Users, X } from "lucide-react";
import { importPlan, restorePlanItems, savePlanItem, setPlanCheck, setPlanItemDeleted, setPlanItemDone, todayLocal } from "@/lib/local/repo";
import { matchPeople, mergePlanItems, parsePlanFile, planItemsFromFile, type PlanFile } from "@/lib/plan/import";
import { mapsLink } from "@/lib/plan/ids";
import { isNow, packLabel, sortStops, stopDates, todayInfo, whoTicks } from "@/lib/plan/format";
import { isShortMapLink, parsePin, pinOf, pinText, routeLink, type Pin } from "@/lib/plan/pins";
import { ACCEPT, fileHref, forgetPlanFile, guessPerson, prepareFile, sizeText, uploadPlanFile } from "@/lib/plan/files";
import { usePersonalKeys } from "@/lib/share/personal";
import type { LocalMember, LocalPlanCheck, LocalPlanItem, LocalTrip, PackScope } from "@/lib/local/types";
import { Avatar, Segmented, Sheet, haptic, toast, useSubmit } from "./ui";
import { AreaRouteLink, FileRow, MapPreview, NoteText, OnlyBadge, StayView, TickButton, TodayCard, TripCalendarButton, chip, useOnline } from "./PlanBits";
import { saveTextFile } from "@/lib/share/device";
import { PinMap, PlanSearch } from "./PlanTools";
import { VoteButton, useOwnerVotes } from "./V14Bits";
import { DropDocsSheet } from "./DropDocs";
import { sortByVotes } from "@/lib/plan/votes";
import { distanceKm } from "@/lib/plan/geo";
import type { PlaceResult } from "@/lib/plan/places";

type View = "itinerary" | "packing" | "docs" | "map" | "us";
type Draft = Partial<LocalPlanItem> & { kind: LocalPlanItem["kind"] };
type Via = { token: string; memberId: string; key: string } | null;

/** Which file addresses already have a copy saved on this phone (the service worker keeps them). */
function useSavedFiles(hrefs: string[], bump: number): Set<string> {
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const key = hrefs.join("|");
  useEffect(() => {
    let alive = true;
    if (typeof caches === "undefined" || !hrefs.length) return;
    void caches.open("nl-guest").then(async (c) => {
      const hits = await Promise.all(hrefs.map(async (h) => ((await c.match(new URL(h, location.origin).toString())) ? h : null)));
      if (alive) setSaved(new Set(hits.filter((x): x is string => !!x)));
    }).catch(() => undefined);
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, bump]);
  return saved;
}

export function PlanPanel({ trip, members, items, checks }: {
  trip: LocalTrip; members: LocalMember[]; items: LocalPlanItem[]; checks: LocalPlanCheck[];
}) {
  // A link ending in #/trip/<id>/docs opens straight on Docs.
  const [view, setView] = useState<View>(() => (typeof window !== "undefined" && /^#\/?trip\/[^/]+\/docs/.test(window.location.hash) ? "docs" : "itinerary"));
  const [draft, setDraft] = useState<Draft | null>(null);
  const [packFor, setPackFor] = useState<LocalPlanItem | null>(null);
  const [importing, setImporting] = useState<PlanFile | null>(null);
  const [personal, setPersonal] = useState(false);
  const [savingAll, setSavingAll] = useState(false);
  const [savedBump, setSavedBump] = useState(0);
  const [searching, setSearching] = useState(false);
  const [pinning, setPinning] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const online = useOnline();
  const me = members.find((m) => m.isOwner);
  // v17: your couple's private space (migration 016), as your person on the trip.
  const role = useTripRole();
  const couple = useAccountCouples(trip.id, role.meId, role.f8);
  const coupleSpace = couple.data?.enabled ? couple.data.space : null;
  const partnerName = coupleSpace?.partnerId ? members.find((m) => m.id === coupleSpace.partnerId)?.displayName ?? "Your partner" : "";
  const keys = usePersonalKeys(trip.id, trip.shareToken, members.map((m) => m.id));
  const via: Via = trip.shareToken && me && keys?.[me.id] ? { token: trip.shareToken, memberId: me.id, key: keys[me.id] } : null;
  const live = useMemo(() => items.filter((i) => !i.deleted).sort((a, b) => a.position - b.position), [items]);
  const ticked = (itemId: string, memberId: string) => checks.some((c) => c.itemId === itemId && c.memberId === memberId && c.checked);
  const doneBy = (itemId: string) => checks.filter((c) => c.itemId === itemId && c.checked).map((c) => c.memberId);
  const nameOf = (id: string) => (members.find((m) => m.id === id)?.isOwner ? "You" : members.find((m) => m.id === id)?.displayName ?? "Someone");
  const firstOf = (id: string) => (members.find((m) => m.id === id)?.isOwner ? "You" : members.find((m) => m.id === id)?.displayName.split(/\s+/)[0] ?? "Someone");
  const { votes, toggle: toggleVote } = useOwnerVotes(trip.id, me?.id ?? null, online);
  const [dropping, setDropping] = useState(false);
  const memberIds = members.map((m) => m.id);
  const withFiles = live.filter((i) => i.filePath);
  const hrefs = withFiles.map((i) => fileHref(i, via));
  const saved = useSavedFiles(hrefs, savedBump);

  function onFile(f: File) {
    void f.text().then((t) => {
      const r = parsePlanFile(t);
      if (!r.ok) toast(r.error);
      else setImporting(r.plan);
    });
  }
  const toggleGroup = (it: LocalPlanItem) => {
    if (!me) return;
    haptic(8);
    void setPlanItemDone(trip.id, it.id, doneBy(it.id).length === 0, me.id);
  };
  async function saveAll() {
    setSavingAll(true);
    let ok = 0;
    for (const h of hrefs) {
      try { const r = await fetch(h, { cache: "no-store" }); if (r.ok) { await r.arrayBuffer(); ok++; } } catch { /* offline */ }
    }
    setSavingAll(false);
    setSavedBump((n) => n + 1);
    toast(ok === hrefs.length ? `All ${ok} files saved on this phone` : `Saved ${ok} of ${hrefs.length}. Try again with better signal.`);
  }

  const fileInput = (
    <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" aria-label="Plan file to import"
      onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onFile(f); }} />
  );

  if (live.length === 0) {
    return (
      <div className="card p-5">
        <p className="display text-[20px] font-bold">Plan the trip together</p>
        <p className="mt-1 text-[14px] text-muted">Stops and places to see, where you&apos;re staying with maps, a packing list, and documents friends can open from their link. They tick things off and add ideas too.</p>
        <div className="mt-4 grid gap-2">
          <button className="btn btn-primary" onClick={() => fileRef.current?.click()}><Upload size={16} /> Import a plan file</button>
          <button className="btn btn-quiet" onClick={() => setDraft({ kind: "base", startsOn: trip.startDate, endsOn: trip.endDate })}><Plus size={16} /> Add the first stop</button>
        </div>
        {fileInput}
        <ImportSheet plan={importing} onClose={() => setImporting(null)} trip={trip} members={members} items={items} />
        <ItemSheet draft={draft} onClose={() => setDraft(null)} trip={trip} members={members} via={via} />
      </div>
    );
  }

  const bases = sortStops(live.filter((i) => i.kind === "base"));
  const under = (id: string, kind: LocalPlanItem["kind"]) => live.filter((i) => i.parentId === id && i.kind === kind);
  const stayOf = (baseId: string) => under(baseId, "stay")[0];
  const ideas = live.filter((i) => i.kind === "idea" && !i.parentId);
  const packs = live.filter((i) => i.kind === "pack");
  const tips = live.filter((i) => i.kind === "note");
  const docs = live.filter((i) => i.kind === "doc");
  const mine = me ? packs.filter((p) => whoTicks(p, memberIds)?.includes(me.id)) : [];
  const minePacked = me ? mine.filter((p) => ticked(p.id, me.id)).length : 0;
  const today = todayLocal();
  const route = routeLink(bases.map((b) => stayOf(b.id)).map((s) => (s ? pinOf(s) : null)).filter((p): p is Pin => !!p));
  const href = (i: LocalPlanItem, dl = false) => fileHref(i, via, dl);
  const packMeter = me && mine.length ? (
    <div>
      <p className="text-[15px]"><span className="font-semibold">You&apos;ve packed {minePacked} of {mine.length}</span></p>
      <div className={`meter mt-2 ${minePacked === mine.length ? "" : "is-tight"}`} role="meter" aria-label="Your packing" aria-valuemin={0} aria-valuemax={mine.length} aria-valuenow={minePacked}>
        <span style={{ width: `${(minePacked / mine.length) * 100}%` }} />
      </div>
    </div>
  ) : null;
  const info = todayInfo(bases, today);
  const nowStop = bases.find((b) => isNow(b, today)) ?? bases.find((b) => (b.startsOn ?? "") >= today) ?? bases[0];
  const nearPin = (nowStop && (pinOf(stayOf(nowStop.id) ?? nowStop))) || bases.map((b) => stayOf(b.id)).map((x) => (x ? pinOf(x) : null)).find(Boolean) || null;

  return (
    <div className="space-y-4">
      <TodayCard info={info} tripName={trip.name} stayOf={stayOf} routeHref={route}
        extra={info?.phase === "before" ? packMeter : null} />
      <button className="flex w-full items-center gap-2 rounded-xl border border-line bg-card px-3 py-2.5 text-left text-[15px] text-muted" onClick={() => setSearching(true)}>
        <SearchIcon size={17} /> Search the trip or find a place
      </button>
      <Segmented<View> label="Plan sections" value={view} onChange={setView}
        options={[{ value: "itinerary", label: "Itinerary" }, { value: "packing", label: "Packing" }, { value: "docs", label: "Docs" }, { value: "map", label: "Map" }, ...(coupleSpace ? [{ value: "us" as const, label: "Us" }] : [])]} />
      {fileInput}

      {view === "us" && coupleSpace ? (
        <CoupleSpaceView title={`${partnerName} & you`} space={coupleSpace} offline={couple.data?.offline} send={couple.send} onSpace={couple.setSpace} />
      ) : view === "itinerary" ? (
        <>
          {route ? <a className="btn btn-quiet w-full" href={route} target="_blank" rel="noreferrer"><Route size={16} /> The whole route in Google Maps</a> : null}
          <TripCalendarButton tripName={trip.name} stops={bases} stayOf={stayOf} save={saveTextFile} />
          {bases.map((b) => {
            const stay = stayOf(b.id);
            const places = under(b.id, "place");
            const done = places.filter((p) => doneBy(p.id).length > 0).length;
            const now = isNow(b, today);
            const areas = [...new Set(places.map((p) => p.area ?? b.title))];
            return (
              <section key={b.id} className={`card p-4 ${now ? "border-[var(--brand)]" : ""}`} aria-label={b.title}>
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="display text-[19px] font-bold">{b.title}{now ? <span className="ml-2 rounded-full bg-[var(--brand-soft)] px-2 py-0.5 align-middle text-[12px] font-semibold text-brand">Now</span> : null}</p>
                    <p className="text-[13px] text-muted">{stopDates(b)}{places.length ? ` · ${done} of ${places.length} done` : ""}</p>
                  </div>
                  <button className="grid size-9 place-items-center rounded-full border border-line" onClick={() => setDraft(b)} aria-label={`Edit ${b.title}`}><Pencil size={14} /></button>
                </div>
                {b.note ? <NoteText text={b.note} className="mt-2 text-[14px] text-muted" /> : null}

                {stay ? (
                  <StayView stay={stay} base={b} tripName={trip.name} translateUrl="/api/translate" onEdit={() => setDraft(stay)} fileHref={stay.filePath ? href(stay) : null} downloadHref={stay.filePath ? href(stay, true) : null} />
                ) : (
                  <button className="mt-3 flex w-full items-center gap-2 rounded-xl border border-dashed border-line px-3 py-2.5 text-[14px] text-brand"
                    onClick={() => setDraft({ kind: "stay", parentId: b.id, startsOn: b.startsOn, endsOn: b.endsOn })}>
                    <BedDouble size={16} /> Add where you&apos;re staying
                  </button>
                )}

                {areas.map((area) => {
                  const pins = places.filter((p) => (p.area ?? b.title) === area).map(pinOf).filter((p): p is Pin => !!p);
                  const routeHere = <AreaRouteLink stay={stay ? pinOf(stay) : null} places={pins} />;
                  return (
                  <div key={area}>
                    {areas.length > 1 || area !== b.title
                      ? <p className="mt-4 mb-1 flex flex-wrap items-baseline justify-between gap-x-2 text-[13px] font-semibold text-muted"><span>{area}</span>{routeHere}</p>
                      : <div className="mt-3">{routeHere}</div>}
                    <ul>
                      {places.filter((p) => (p.area ?? b.title) === area).map((p) => (
                        <PlaceRow key={p.id} item={p} done={doneBy(p.id).length > 0} by={doneBy(p.id).map(nameOf)} addedBy={p.addedBy ? nameOf(p.addedBy) : null}
                          onToggle={() => toggleGroup(p)} onEdit={() => setDraft(p)} />
                      ))}
                    </ul>
                  </div>
                  );
                })}
                <QuickAddRow placeholder={`Add a place in ${b.title}`} onAdd={(title) => savePlanItem({ tripId: trip.id, kind: "place", parentId: b.id, area: areas.length === 1 ? areas[0] : b.title, title })} />
              </section>
            );
          })}

          <section className="card p-4" aria-label="Ideas">
            <p className="display flex items-center gap-2 text-[17px] font-bold"><Lightbulb size={17} className="text-[var(--accent)]" /> Ideas</p>
            <ul className="mt-2">
              {sortByVotes(ideas, votes).map((p) => (
                <PlaceRow key={p.id} item={p} done={doneBy(p.id).length > 0} by={doneBy(p.id).map(nameOf)} addedBy={p.addedBy ? nameOf(p.addedBy) : null}
                  onToggle={() => toggleGroup(p)} onEdit={() => setDraft(p)}
                  extra={<VoteButton title={p.title} voters={votes[p.id] ?? []} mine={!!me && (votes[p.id] ?? []).includes(me.id)} nameOf={firstOf} onToggle={() => void toggleVote(p.id)} />} />
              ))}
            </ul>
            <QuickAddRow placeholder="Add an idea" onAdd={(title) => savePlanItem({ tripId: trip.id, kind: "idea", title })} />
          </section>
          <button className="btn btn-quiet w-full" onClick={() => setDraft({ kind: "base", startsOn: bases.at(-1)?.endsOn ?? trip.startDate, endsOn: null })}><Plus size={16} /> Add a stop</button>
        </>
      ) : view === "map" ? (
        <>
          <PinMap items={live} stops={bases} stayOf={stayOf} stopFirst={bases.find((b) => isNow(b, today))?.id ?? null} />
          {live.some((i) => (i.kind === "place" || i.kind === "idea") && i.parentId && !pinOf(i)) ? (
            <button className="btn btn-quiet w-full" onClick={() => setPinning(true)}><MapPin size={16} /> Find pins for places without one</button>
          ) : null}
        </>
      ) : view === "packing" ? (
        <>
          {packMeter ? <div className="card p-4">{packMeter}</div> : null}
          {tips.map((t) => (
            <button key={t.id} className="flex w-full items-start gap-2 rounded-xl border border-line bg-card p-3 text-left text-[14px]" onClick={() => setDraft(t)}>
              <Lightbulb size={16} className="mt-0.5 shrink-0 text-[var(--accent)]" /> <span>{t.title}</span>
            </button>
          ))}
          <ul className="card divide-y divide-[var(--border)]">
            {packs.map((p) => {
              const who = whoTicks(p, memberIds);
              const iTick = !!me && (who === null || who.includes(me.id));
              const label = packLabel(p, memberIds, memberIds.filter((id) => ticked(p.id, id)), nameOf);
              const open = p.scope === "shared" && !p.assigneeIds.length && !doneBy(p.id).length;
              return (
                <li key={p.id} className="flex items-center gap-3 px-3 py-2.5">
                  {iTick && me ? (
                    <TickButton checked={ticked(p.id, me.id)} label={`Packed ${p.title}`} onClick={() => { haptic(8); void setPlanCheck(trip.id, p.id, me.id, !ticked(p.id, me.id)); }} />
                  ) : <span className="size-[26px] shrink-0" aria-hidden />}
                  <button className="min-w-0 flex-1 text-left" onClick={() => setDraft(p)}>
                    <span className={`block ${me && ticked(p.id, me.id) ? "text-muted line-through" : ""}`}>{p.title}</span>
                    {p.note ? <span className="block text-[12px] text-muted">{p.note}</span> : null}
                  </button>
                  <button className={`shrink-0 rounded-full border px-2.5 py-1 text-[12px] font-semibold ${open ? "border-[var(--accent)] text-ink" : "border-line text-muted"}`}
                    onClick={() => setPackFor(p)} aria-label={`Who's packed ${p.title}`}>{label}</button>
                </li>
              );
            })}
          </ul>
          <QuickAddRow placeholder="Add something to pack (everyone)" onAdd={(title) => savePlanItem({ tripId: trip.id, kind: "pack", title, scope: "each" })} />
        </>
      ) : (
        <>
          {withFiles.length ? (
            <div className="card flex items-center gap-3 p-3">
              <CloudDownload size={20} className="shrink-0 text-brand" />
              <p className="min-w-0 flex-1 text-[14px]">
                <span className="font-semibold">{saved.size} of {withFiles.length} {withFiles.length === 1 ? "file" : "files"} saved on this phone</span>
                <span className="block text-[12px] text-muted">Saved files open with no signal.</span>
              </p>
              <button className={chip} style={{ fontSize: 13 }} disabled={!online || savingAll || saved.size === withFiles.length} onClick={() => void saveAll()}>
                {savingAll ? "Saving…" : saved.size === withFiles.length ? "All saved" : "Save all"}
              </button>
            </div>
          ) : null}
          {docs.map((d) => (
            <section key={d.id} className="card p-4" aria-label={d.title}>
              <div className="flex items-start gap-2">
                <FileText size={17} className="mt-1 shrink-0 text-brand" />
                <div className="min-w-0 flex-1">
                  <p className="display text-[17px] font-bold">{d.title}</p>
                  <OnlyBadge names={d.assigneeIds.map(nameOf)} />
                </div>
                <button className="grid size-9 place-items-center rounded-full border border-line" onClick={() => setDraft(d)} aria-label={`Edit ${d.title}`}><Pencil size={14} /></button>
              </div>
              {d.note ? <NoteText text={d.note} className="mt-2 text-[14px]" /> : null}
              {d.filePath ? <FileRow item={d} href={href(d)} downloadHref={href(d, true)} saved={saved.has(href(d))} /> : (
                <button className="mt-3 flex w-full items-center gap-2 rounded-xl border border-dashed border-line px-3 py-2.5 text-[14px] text-brand" onClick={() => setDraft(d)}>
                  <Paperclip size={15} /> Attach a PDF or photo
                </button>
              )}
              {d.url ? <a className="btn btn-quiet mt-3 w-full" href={d.url} target="_blank" rel="noreferrer"><ExternalLink size={15} /> Open link</a> : null}
            </section>
          ))}
          <button className="btn btn-primary w-full" disabled={!online} onClick={() => setDropping(true)}><Upload size={16} /> Drop documents{online ? "" : " (needs signal)"}</button>
          <DropDocsSheet open={dropping} onClose={() => setDropping(false)} trip={trip} members={members} items={live} />
          <div className="grid grid-cols-2 gap-2">
            <button className="btn btn-quiet" onClick={() => setDraft({ kind: "doc" })}><FilePlus2 size={16} /> Add a document</button>
            <button className="btn btn-quiet" onClick={() => setPersonal(true)}><Users size={16} /> Personal files</button>
          </div>
          <p className="px-1 text-[12px] text-muted">
            Everyone on the trip link sees documents marked &quot;Everyone&quot;. Passports, ETAs and visas: use Personal files, so each opens only for that person once they sign in with their date of birth.
          </p>
          {bases.some((b) => stayOf(b.id)) ? (
            <section className="card p-4" aria-label="Where we're staying">
              <p className="display text-[17px] font-bold">Where we&apos;re staying</p>
              {route ? <a className="mt-1 inline-flex items-center gap-1.5 text-[14px] font-semibold text-brand" href={route} target="_blank" rel="noreferrer"><Route size={15} /> Route through all stays</a> : null}
              {bases.map((b) => stayOf(b.id)).map((s, i) => s ? (
                <StayView key={s.id} stay={s} base={bases[i]} showBase defaultOpen translateUrl="/api/translate" onEdit={() => setDraft(s)}
                  fileHref={s.filePath ? href(s) : null} downloadHref={s.filePath ? href(s, true) : null} />
              ) : null)}
            </section>
          ) : null}
        </>
      )}

      <button className="btn btn-ghost w-full text-[13px] text-muted" onClick={() => fileRef.current?.click()}><Upload size={14} /> Import or update from a plan file</button>

      <ItemSheet draft={draft} onClose={() => setDraft(null)} trip={trip} members={members} via={via} />
      <PlanSearch open={searching} onClose={() => setSearching(false)} items={live} stops={bases} stayOf={stayOf} placesUrl="/api/places"
        near={nearPin} canAdd onOpenItem={(item) => setDraft(item)}
        onAdd={async (r: PlaceResult, stopId) => {
          await savePlanItem({ tripId: trip.id, kind: stopId ? "place" : "idea", parentId: stopId, area: stopId ? bases.find((b) => b.id === stopId)?.title ?? null : null, title: r.name, note: r.address || null, lat: r.lat, lng: r.lng });
          toast(`Added ${r.name}`);
        }} />
      <PinFinder open={pinning} onClose={() => setPinning(false)} trip={trip} items={live} stops={bases} stayOf={stayOf} />
      <PackSheet item={packFor} onClose={() => setPackFor(null)} trip={trip} members={members} checks={checks} />
      <ImportSheet plan={importing} onClose={() => setImporting(null)} trip={trip} members={members} items={items} />
      <PersonalFilesSheet open={personal} onClose={() => setPersonal(false)} trip={trip} members={members} />
    </div>
  );
}

function PlaceRow({ item, done, by, addedBy, onToggle, onEdit, extra }: {
  item: LocalPlanItem; done: boolean; by: string[]; addedBy: string | null; onToggle: () => void; onEdit: () => void; extra?: React.ReactNode;
}) {
  const pin = pinOf(item);
  return (
    <li className="flex items-center gap-3 py-1.5">
      <TickButton checked={done} label={`Done: ${item.title}`} onClick={onToggle} />
      <button className="min-w-0 flex-1 text-left" onClick={onEdit}>
        <span className={`block ${done ? "text-muted line-through" : ""}`}>{item.title}</span>
        {(item.note || addedBy || (done && by.length)) ? (
          <span className="block text-[12px] text-muted">{[item.note, addedBy ? `added by ${addedBy}` : null, done && by.length ? `ticked by ${by.join(", ")}` : null].filter(Boolean).join(" · ")}</span>
        ) : null}
      </button>
      {extra}
      <a className="grid size-9 shrink-0 place-items-center rounded-lg text-muted" href={item.url ?? (pin ? `https://www.google.com/maps/search/?api=1&query=${pin.lat}%2C${pin.lng}` : mapsLink(item.title, item.area))} target="_blank" rel="noreferrer" aria-label={`${item.title} on the map`}>
        {item.url ? <ExternalLink size={15} /> : <MapPin size={15} />}
      </a>
    </li>
  );
}

function QuickAddRow({ placeholder, onAdd }: { placeholder: string; onAdd: (title: string) => Promise<unknown> | void }) {
  const [v, setV] = useState("");
  return (
    <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); const t = v.trim(); if (!t) return; void onAdd(t); setV(""); haptic(8); }}>
      <input className="field min-w-0 flex-1" value={v} maxLength={120} onChange={(e) => setV(e.target.value)} placeholder={placeholder} aria-label={placeholder} enterKeyHint="done" />
      <button className="btn btn-quiet shrink-0 px-3" disabled={!v.trim()} aria-label="Add"><Plus size={16} /></button>
    </form>
  );
}

const KIND_TITLE: Record<LocalPlanItem["kind"], string> = {
  base: "Stop", place: "Place", stay: "Where you're staying", pack: "Packing item", doc: "Document", idea: "Idea", note: "Tip",
};

type Prepared = { blob: Blob; name: string; type: import("@/lib/plan/fileinfo").FileType };

function ItemSheet({ draft, onClose, trip, members, via }: { draft: Draft | null; onClose: () => void; trip: LocalTrip; members: LocalMember[]; via: Via }) {
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [url, setUrl] = useState("");
  const [area, setArea] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [scope, setScope] = useState<PackScope>("each");
  const [assignees, setAssignees] = useState<string[]>([]);
  const [pinInput, setPinInput] = useState("");
  const [pin, setPin] = useState<Pin | null>(null);
  const [pinMsg, setPinMsg] = useState<string | null>(null);
  const [newFile, setNewFile] = useState<Prepared | null>(null);
  const [dropFile, setDropFile] = useState(false);
  const [fileErr, setFileErr] = useState<string | null>(null);
  const [onlySome, setOnlySome] = useState(false);
  const [busy, submit] = useSubmit();
  const online = useOnline();
  const attachRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!draft) return;
    setTitle(draft.title ?? ""); setNote(draft.note ?? ""); setUrl(draft.url ?? ""); setArea(draft.area ?? "");
    setStart(draft.startsOn ?? ""); setEnd(draft.endsOn ?? ""); setScope(draft.scope ?? "each"); setAssignees(draft.assigneeIds ?? []);
    const p = pinOf(draft);
    setPin(p); setPinInput(p ? pinText(p) : ""); setPinMsg(null);
    setNewFile(null); setDropFile(false); setFileErr(null); setOnlySome(draft.kind === "doc" && (draft.assigneeIds?.length ?? 0) > 0);
  }, [draft]);
  if (!draft) return null;
  const k = draft.kind;
  const canPin = k === "stay" || k === "place";
  const canFile = k === "doc" || k === "stay";
  const urlOk = !url.trim() || /^https?:\/\//.test(url.trim());
  const datesOk = !start || !end || end >= start;
  const hasFile = !!newFile || (!!draft.filePath && !dropFile);
  const docVisible = k === "doc" && onlySome ? assignees : [];

  async function readPin(text: string) {
    setPinInput(text);
    if (!text.trim()) { setPin(null); setPinMsg(null); return; }
    const p = parsePin(text);
    if (p) { setPin(p); setPinMsg(null); return; }
    if (isShortMapLink(text)) {
      setPinMsg("Reading the link…");
      try {
        const r = await fetch(`/api/plan/pin?u=${encodeURIComponent(text.trim())}`);
        const j = (await r.json()) as { pin?: Pin; error?: string };
        if (j.pin) { setPin(j.pin); setPinMsg(null); } else { setPin(null); setPinMsg(j.error ?? "No pin in that link."); }
      } catch { setPin(null); setPinMsg("Couldn't read that link offline. Paste the full link, or try with signal."); }
      return;
    }
    setPin(null);
    setPinMsg("Paste a Google Maps link, or coordinates like 6.8971, 79.8832.");
  }
  async function pickFile(f: File | undefined) {
    setFileErr(null);
    if (!f) return;
    const r = await prepareFile(f);
    if (!r.ok) { setFileErr(r.error); return; }
    setNewFile(r); setDropFile(false);
  }

  const save = () => submit(async () => {
    const id = draft.id ?? crypto.randomUUID();
    let file: { filePath: string | null; fileName?: string | null; fileType?: string | null; fileSize?: number | null } | undefined;
    if (newFile) {
      if (!navigator.onLine) { setFileErr("Uploading needs signal. Save without the file, or try again when you're online."); return; }
      try { file = await uploadPlanFile(trip.id, id, newFile); } catch (e) { setFileErr(e instanceof Error ? e.message : "Upload failed."); return; }
    } else if (dropFile) file = { filePath: null };
    const old = draft.filePath;
    await savePlanItem({
      id, tripId: trip.id, kind: k, parentId: draft.parentId ?? null, title, note, url,
      area: k === "place" ? area : draft.area ?? null,
      startsOn: k === "base" || k === "stay" ? start || null : draft.startsOn ?? null,
      endsOn: k === "base" || k === "stay" ? end || null : draft.endsOn ?? null,
      scope: k === "pack" ? scope : null,
      assigneeIds: k === "pack" && scope !== "each" ? assignees : k === "doc" ? docVisible : [],
      ...(canPin ? { lat: pin?.lat ?? null, lng: pin?.lng ?? null } : {}),
      ...(file ? { filePath: file.filePath, fileName: file.fileName ?? null, fileType: file.fileType ?? null, fileSize: file.fileSize ?? null } : {}),
    });
    if (file && old && old !== file.filePath) void forgetPlanFile(old);
    toast(draft.id ? "Saved" : `Added ${title.trim()}`);
    onClose();
  });
  function remove() {
    if (!draft?.id) return;
    const t = draft.title;
    void setPlanItemDeleted(draft.id, true).then((ids) => {
      toast(`Removed ${t}`, { label: "Undo", run: () => void restorePlanItems(ids) });
    });
    onClose();
  }
  const titleLabel = k === "base" ? "Where (town or area)" : k === "stay" ? "Name of the place" : "Name";
  const people = members.filter((m) => !m.deleted);
  return (
    <Sheet open onClose={onClose} title={draft.id ? `Edit ${KIND_TITLE[k].toLowerCase()}` : `Add ${KIND_TITLE[k].toLowerCase()}`}
      footer={<button className="btn btn-primary w-full" disabled={!title.trim() || !urlOk || !datesOk || busy || (k === "doc" && onlySome && !assignees.length)} onClick={() => void save()}>{busy ? (newFile ? "Uploading…" : "Saving…") : draft.id ? "Save" : "Add"}</button>}>
      <label className="label" htmlFor="pi-title">{titleLabel}</label>
      <input id="pi-title" className="field" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} autoFocus={!draft.id} />
      {k === "place" ? (<>
        <label className="label mt-4" htmlFor="pi-area">Area</label>
        <input id="pi-area" className="field" maxLength={60} value={area} onChange={(e) => setArea(e.target.value)} placeholder="Unawatuna" />
      </>) : null}
      {k === "base" || k === "stay" ? (
        <div className="mt-4 grid grid-cols-2 gap-3">
          <div><label className="label" htmlFor="pi-start">{k === "stay" ? "Check-in" : "From"}</label><input id="pi-start" className="field" type="date" value={start} onChange={(e) => setStart(e.target.value)} /></div>
          <div><label className="label" htmlFor="pi-end">{k === "stay" ? "Check-out" : "To"}</label><input id="pi-end" className="field" type="date" value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} /></div>
        </div>
      ) : null}
      {canPin ? (<>
        <label className="label mt-4" htmlFor="pi-pin">Map pin</label>
        <input id="pi-pin" className="field" inputMode="url" autoCapitalize="none" value={pinInput} onChange={(e) => void readPin(e.target.value)} placeholder="Paste a Google Maps link" />
        {pin ? <p className="mt-1 text-[13px] text-brand">📍 Pinned at {pinText(pin)}</p> : pinMsg ? <p className="mt-1 text-[13px] text-muted">{pinMsg}</p> : <p className="mt-1 text-[13px] text-muted">In Google Maps: drop a pin, Share, Copy link, paste here.</p>}
        {pin ? <MapPreview item={{ lat: pin.lat, lng: pin.lng, title: title || "this place" }} /> : null}
      </>) : null}
      {k === "pack" ? (<>
        <p className="label mt-4">Who packs it</p>
        <Segmented<PackScope> label="Who packs it" value={scope} onChange={setScope}
          options={[{ value: "each", label: "Everyone" }, { value: "shared", label: "One for all" }, { value: "some", label: "Some people" }]} />
        {scope !== "each" ? (<>
          <p className="mt-2 text-[13px] text-muted">{scope === "shared" ? "Who's bringing it for the group?" : "Who needs it? Leave empty for \"whoever needs it\"."}</p>
          <PeoplePicker people={people} selected={assignees} single={scope === "shared"} onChange={setAssignees} />
        </>) : null}
      </>) : null}
      {canFile ? (<>
        <p className="label mt-4">{k === "stay" ? "Booking PDF or screenshot" : "File"}</p>
        {hasFile ? (
          <div className="flex items-center gap-3 rounded-xl border border-line bg-sunken p-2.5">
            <FileText size={18} className="shrink-0 text-brand" />
            <span className="min-w-0 flex-1 truncate text-[14px]">{newFile ? `${newFile.name} · ${sizeText(newFile.blob.size)} (uploads when you save)` : `${draft.fileName} · ${sizeText(draft.fileSize)}`}</span>
            {!newFile && draft.filePath ? <a className={chip} href={fileHref(draft as LocalPlanItem, via)} target="_blank" rel="noreferrer">View</a> : null}
            <button type="button" className="grid size-9 place-items-center rounded-lg border border-line bg-card" aria-label="Remove the file" onClick={() => { setNewFile(null); setDropFile(true); }}><X size={15} /></button>
          </div>
        ) : null}
        <button type="button" className="btn btn-quiet mt-2 w-full" disabled={!online} onClick={() => attachRef.current?.click()}>
          <Paperclip size={15} /> {hasFile ? "Replace the file" : "Attach a PDF or photo"}
        </button>
        <input ref={attachRef} type="file" accept={ACCEPT} className="hidden" aria-label="File to attach" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void pickFile(f); }} />
        {!online ? <p className="mt-1 text-[13px] text-muted">Attaching a file needs signal.</p> : <p className="mt-1 text-[13px] text-muted">PDF or photo, up to 4 MB. Big photos are shrunk for you.</p>}
        {fileErr ? <p className="mt-1 text-[13px] text-danger" role="alert">{fileErr}</p> : null}
      </>) : null}
      {k === "doc" ? (<>
        <p className="label mt-4">Who can open it</p>
        <Segmented<"all" | "some"> label="Who can open it" value={onlySome ? "some" : "all"} onChange={(v) => setOnlySome(v === "some")}
          options={[{ value: "all", label: "Everyone on the trip" }, { value: "some", label: "Only some people" }]} />
        {onlySome ? (<>
          <p className="mt-2 text-[13px] text-muted">Only they can open it, after signing in with their date of birth. You always can.</p>
          <PeoplePicker people={people} selected={assignees} onChange={setAssignees} />
        </>) : hasFile ? <p className="mt-2 text-[13px] text-[var(--accent)]">Anyone with the trip link can open this file. If it shows passport numbers or birthdays, choose &quot;Only some people&quot;.</p> : null}
      </>) : null}
      {k !== "note" ? (<>
        <label className="label mt-4" htmlFor="pi-note">{k === "stay" ? "Address and details" : "Note"}</label>
        <textarea id="pi-note" className="field min-h-[80px]" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)}
          placeholder={k === "stay" ? "Address on the first line, then check-in time, host's number, booking code" : k === "doc" ? "Policy number, helpline, what to carry" : "Optional"} />
        <label className="label mt-4" htmlFor="pi-url">{k === "stay" ? "Booking link" : "Link"} (optional)</label>
        <input id="pi-url" className="field" inputMode="url" autoCapitalize="none" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" />
        {!urlOk ? <p className="mt-1 text-[13px] text-danger">Links start with https://</p> : null}
      </>) : null}
      {!datesOk ? <p className="mt-1 text-[13px] text-danger">The end date is before the start date.</p> : null}
      {draft.id ? <button className="btn btn-danger mt-6 w-full" onClick={remove}>Remove{k === "base" ? " this stop and everything in it" : ""}</button> : null}
    </Sheet>
  );
}

function PeoplePicker({ people, selected, onChange, single }: { people: LocalMember[]; selected: string[]; onChange: (ids: string[]) => void; single?: boolean }) {
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {people.map((m) => (
        <button key={m.id} type="button" className="chip" aria-pressed={selected.includes(m.id)}
          onClick={() => onChange(selected.includes(m.id) ? selected.filter((x) => x !== m.id) : single ? [m.id] : [...selected, m.id])}>
          <Avatar name={m.displayName} id={m.id} size={20} /> {m.isOwner ? "You" : m.displayName}
        </button>
      ))}
    </div>
  );
}

/** One file per person (ETAs, visas, passports): each opens only for that person once they've signed in. */
function PersonalFilesSheet({ open, onClose, trip, members }: { open: boolean; onClose: () => void; trip: LocalTrip; members: LocalMember[] }) {
  const [label, setLabel] = useState("Sri Lanka ETA");
  const [rows, setRows] = useState<Array<{ file: File; memberId: string; status: string }>>([]);
  const [busy, setBusy] = useState(false);
  const online = useOnline();
  const pickRef = useRef<HTMLInputElement>(null);
  const people = members.filter((m) => !m.deleted);
  useEffect(() => { if (open) { setRows([]); setBusy(false); } }, [open]);
  if (!open) return null;
  const first = (m: LocalMember) => m.displayName.split(/\s+/)[0];
  const ready = rows.length > 0 && rows.every((r) => r.memberId) && label.trim().length > 0;
  async function run() {
    setBusy(true);
    let done = 0;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const m = people.find((x) => x.id === r.memberId)!;
      const set = (status: string) => setRows((list) => list.map((x, j) => (j === i ? { ...x, status } : x)));
      set("Uploading…");
      const prepared = await prepareFile(r.file);
      if (!prepared.ok) { set(prepared.error); continue; }
      try {
        const id = crypto.randomUUID();
        const info = await uploadPlanFile(trip.id, id, prepared);
        await savePlanItem({ id, tripId: trip.id, kind: "doc", title: `${label.trim()} · ${first(m)}`.slice(0, 120), assigneeIds: [m.id], ...info });
        set("Done"); done++;
      } catch (e) { set(e instanceof Error ? e.message : "Upload failed"); }
    }
    setBusy(false);
    toast(`${done} of ${rows.length} personal files added`);
    if (done === rows.length) onClose();
  }
  return (
    <Sheet open onClose={onClose} title="Personal files"
      footer={<button className="btn btn-primary w-full" disabled={!ready || busy || !online} onClick={() => void run()}>{busy ? "Uploading…" : `Upload ${rows.length || ""} ${rows.length === 1 ? "file" : "files"}`}</button>}>
      <p className="text-[14px] text-muted">Pick everyone&apos;s files at once (one per person). Each becomes a document only that person can open, once they sign in with their date of birth.</p>
      <label className="label mt-4" htmlFor="pf-label">Call them</label>
      <input id="pf-label" className="field" maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} />
      <button type="button" className="btn btn-quiet mt-3 w-full" disabled={busy || !online} onClick={() => pickRef.current?.click()}><Paperclip size={15} /> Choose files</button>
      <input ref={pickRef} type="file" multiple accept={ACCEPT} className="hidden" aria-label="Personal files to upload"
        onChange={(e) => { const fs = [...(e.target.files ?? [])]; e.target.value = ""; setRows(fs.map((f) => ({ file: f, memberId: guessPerson(f.name, people)?.id ?? "", status: "" }))); }} />
      {!online ? <p className="mt-1 text-[13px] text-muted">Uploading needs signal.</p> : null}
      <ul className="mt-3 space-y-2">
        {rows.map((r, i) => (
          <li key={i} className="rounded-xl border border-line p-2.5">
            <p className="truncate text-[14px] font-medium">{r.file.name} <span className="font-normal text-muted">· {sizeText(r.file.size)}</span></p>
            <select className="field mt-1.5" aria-label={`Who is ${r.file.name} for?`} value={r.memberId} disabled={busy}
              onChange={(e) => setRows((list) => list.map((x, j) => (j === i ? { ...x, memberId: e.target.value } : x)))}>
              <option value="">Who is this for?</option>
              {people.map((m) => <option key={m.id} value={m.id}>{m.isOwner ? `${m.displayName} (you)` : m.displayName}</option>)}
            </select>
            {r.status ? <p className={`mt-1 text-[13px] ${r.status === "Done" ? "text-brand" : r.status === "Uploading…" ? "text-muted" : "text-danger"}`}>{r.status}</p> : null}
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

function PackSheet({ item, onClose, trip, members, checks }: { item: LocalPlanItem | null; onClose: () => void; trip: LocalTrip; members: LocalMember[]; checks: LocalPlanCheck[] }) {
  if (!item) return null;
  const live = members.filter((m) => !m.deleted);
  const who = whoTicks(item, live.map((m) => m.id));
  const list = live.filter((m) => who === null || who.includes(m.id));
  const on = (id: string) => checks.some((c) => c.itemId === item.id && c.memberId === id && c.checked);
  return (
    <Sheet open onClose={onClose} title={item.title}>
      {item.scope === "shared" ? (<>
        <p className="mb-2 text-[14px] text-muted">One person brings this for everyone. Who&apos;s bringing it?</p>
        <div className="mb-4 flex flex-wrap gap-2">
          {live.map((m) => (
            <button key={m.id} type="button" className="chip" aria-pressed={item.assigneeIds[0] === m.id}
              onClick={() => void savePlanItem({ id: item.id, tripId: trip.id, kind: "pack", title: item.title, assigneeIds: item.assigneeIds[0] === m.id ? [] : [m.id] }).then(onClose)}>
              <Avatar name={m.displayName} id={m.id} size={20} /> {m.isOwner ? "You" : m.displayName}
            </button>
          ))}
        </div>
      </>) : null}
      {list.length ? (<>
        <p className="mb-1 text-[14px] text-muted">{item.scope === "shared" ? "Packed?" : "Tap to tick for someone who told you they've packed it."}</p>
        <ul className="divide-y divide-[var(--border)]">
          {list.map((m) => (
            <li key={m.id} className="flex items-center gap-3 py-2">
              <Avatar name={m.displayName} id={m.id} size={28} />
              <span className="flex-1">{m.isOwner ? "You" : m.displayName}</span>
              <TickButton checked={on(m.id)} label={`${m.displayName} packed ${item.title}`} onClick={() => void setPlanCheck(trip.id, item.id, m.id, !on(m.id))} />
            </li>
          ))}
        </ul>
      </>) : null}
    </Sheet>
  );
}

function ImportSheet({ plan, onClose, trip, members, items }: { plan: PlanFile | null; onClose: () => void; trip: LocalTrip; members: LocalMember[]; items: LocalPlanItem[] }) {
  const [addPeople, setAddPeople] = useState(true);
  const [replace, setReplace] = useState(false);
  const [busy, submit] = useSubmit();
  // The file's "you" is the trip's owner (repo.importPlan matches it the same way).
  const realMembers = useMemo(() => members.map((m) => ({ ...m, isOwner: isRealOwner(m) })), [members]);
  const preview = useMemo(() => {
    if (!plan) return null;
    const { byName } = matchPeople(plan, realMembers);
    let n = 0;
    const fileItems = planItemsFromFile(plan, () => `new-${n++}`, (name) => byName.get(name.trim().toLowerCase()));
    return mergePlanItems(fileItems, items);
  }, [plan, realMembers, items]);
  if (!plan || !preview) return null;
  const { missing } = matchPeople(plan, realMembers);
  const places = plan.itinerary.reduce((n, b) => n + b.areas.reduce((m, a) => m + a.places.length, 0), 0);
  const pins = plan.itinerary.filter((b) => b.stay?.pin).length;
  const updating = items.some((i) => !i.deleted);
  const run = () => submit(async () => {
    const r = await importPlan(trip.id, plan, addPeople, replace);
    toast([r.added ? `Added ${r.added} to the plan` : null, r.updated ? `updated ${r.updated}` : null, r.removed ? `removed ${r.removed} old` : null].filter(Boolean).join(", ").replace(/^./, (c) => c.toUpperCase()) + (r.people ? `, and ${r.people} people` : "") + (r.added || r.updated || r.people || r.removed ? "." : "Nothing new in that file."));
    onClose();
  });
  return (
    <Sheet open onClose={onClose} title={`${updating ? "Update from" : "Import"} ${plan.title ?? "plan"}`}
      footer={<button className="btn btn-primary w-full" disabled={busy || (!preview.create.length && !preview.update.length && !(addPeople && missing.length) && !(replace && preview.stale.length))} onClick={() => void run()}>{updating ? "Update the plan" : "Import"}</button>}>
      <ul className="space-y-1 text-[15px]">
        <li>{plan.itinerary.length} stops, {places} places to see{pins ? `, ${pins} stays with map pins` : plan.itinerary.some((b) => b.stay) ? ", stays" : ""}</li>
        <li>{plan.checklist.length} things on the packing list</li>
        {plan.ideas.length ? <li>{plan.ideas.length} ideas</li> : null}
        {plan.documents.length ? <li>{plan.documents.length} documents: {plan.documents.map((d) => d.title).join(", ")}</li> : null}
      </ul>
      {updating ? (
        <p className="mt-4 rounded-xl bg-sunken p-3 text-[14px]">
          <span className="font-semibold">{preview.create.length} new, {preview.update.length} updated{replace ? `, ${preview.stale.length} removed` : ""}.</span> Things already in the plan get the file&apos;s pins and details{replace ? "" : "; nothing is removed"}, and nothing you typed is wiped.
        </p>
      ) : null}
      {updating && preview.stale.length ? (
        <label className="mt-3 flex items-start gap-3 rounded-xl bg-sunken p-3 text-[14px]">
          <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[var(--brand)]" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
          <span>Replace the itinerary: remove {preview.stale.length} stops, stays and places that aren&apos;t in this file. Packing, documents and ideas stay.</span>
        </label>
      ) : null}
      {missing.length ? (
        <label className="mt-4 flex items-start gap-3 rounded-xl bg-sunken p-3 text-[14px]">
          <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[var(--brand)]" checked={addPeople} onChange={(e) => setAddPeople(e.target.checked)} />
          <span>Add {missing.length} {missing.length === 1 ? "person" : "people"} who aren&apos;t in this trip yet: {missing.join(", ")}</span>
        </label>
      ) : <p className="mt-4 text-[14px] text-muted">Everyone in the plan is already in this trip.</p>}
      <p className="mt-3 text-[13px] text-muted">Nothing here touches expenses or balances.</p>
    </Sheet>
  );
}

/** Looks up map pins for places that don't have one (OpenStreetMap), for you to check before saving. */
function PinFinder({ open, onClose, trip, items, stops, stayOf }: {
  open: boolean; onClose: () => void; trip: LocalTrip; items: LocalPlanItem[]; stops: LocalPlanItem[]; stayOf: (id: string) => LocalPlanItem | undefined;
}) {
  type Row = { item: LocalPlanItem; found: PlaceResult | null; km: number | null; pick: boolean; done: boolean };
  const [rows, setRows] = useState<Row[]>([]);
  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const online = useOnline();
  const stopTitle = (id: string | null) => stops.find((s) => s.id === id)?.title ?? "";
  useEffect(() => {
    if (!open) return;
    setRows(items.filter((i) => (i.kind === "place" || i.kind === "idea") && i.parentId && !pinOf(i)).slice(0, 30)
      .map((item) => ({ item, found: null, km: null, pick: false, done: false })));
  }, [open, items]);
  if (!open) return null;
  async function run() {
    setRunning(true);
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const stay = stayOf(r.item.parentId!);
      const near = stay ? pinOf(stay) : null;
      try {
        const u = new URL("/api/places", location.origin);
        u.searchParams.set("q", `${r.item.title}, ${r.item.area || stopTitle(r.item.parentId)}`);
        if (near) { u.searchParams.set("lat", String(near.lat)); u.searchParams.set("lng", String(near.lng)); }
        const j = (await (await fetch(u)).json()) as { results?: PlaceResult[] };
        const best = (j.results ?? []).map((x) => ({ x, km: near ? distanceKm(near, x) : null })).filter((c) => c.km === null || c.km < 40).sort((a, b) => (a.km ?? 0) - (b.km ?? 0))[0];
        setRows((list) => list.map((x, k) => (k === i ? { ...x, found: best?.x ?? null, km: best?.km ?? null, pick: !!best && (best.km === null || best.km < 15), done: true } : x)));
      } catch {
        setRows((list) => list.map((x, k) => (k === i ? { ...x, done: true } : x)));
      }
    }
    setRunning(false);
  }
  const picked = rows.filter((r) => r.pick && r.found);
  async function save() {
    setSaving(true);
    for (const r of picked) await savePlanItem({ id: r.item.id, tripId: trip.id, kind: r.item.kind, title: r.item.title, lat: r.found!.lat, lng: r.found!.lng });
    setSaving(false);
    toast(`Pinned ${picked.length} ${picked.length === 1 ? "place" : "places"}`);
    onClose();
  }
  const started = rows.some((r) => r.done);
  return (
    <Sheet open onClose={onClose} title="Find pins"
      footer={started
        ? <button className="btn btn-primary w-full" disabled={running || saving || !picked.length} onClick={() => void save()}>{running ? "Looking…" : `Pin ${picked.length} ${picked.length === 1 ? "place" : "places"}`}</button>
        : <button className="btn btn-primary w-full" disabled={!online || !rows.length} onClick={() => void run()}>Look up {rows.length} {rows.length === 1 ? "place" : "places"}</button>}>
      <p className="text-[14px] text-muted">Looks each place up on OpenStreetMap near its stay (about a second each). Check the matches; untick any that look wrong. Small spots like a rope swing may not be on the map; pin those by hand.</p>
      {!online ? <p className="mt-2 text-[13px] text-muted">Needs signal.</p> : null}
      <ul className="mt-3 divide-y divide-[var(--border)]">
        {rows.map((r, i) => (
          <li key={r.item.id} className="flex items-start gap-3 py-2">
            <input type="checkbox" className="mt-1 size-5 shrink-0 accent-[var(--brand)]" disabled={!r.found} checked={r.pick}
              aria-label={`Pin ${r.item.title}`} onChange={(e) => setRows((list) => list.map((x, k) => (k === i ? { ...x, pick: e.target.checked } : x)))} />
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{r.item.title}</span>
              <span className="block text-[12px] text-muted">
                {!r.done ? (running ? "Waiting…" : stopTitle(r.item.parentId)) : r.found ? `${r.found.name}${r.km !== null ? ` · ${r.km < 1 ? "<1" : Math.round(r.km)} km from the stay` : ""}` : "Not found on the map"}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
