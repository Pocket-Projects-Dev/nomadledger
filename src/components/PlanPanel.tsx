"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { BedDouble, Check, ExternalLink, FileText, Lightbulb, MapPin, Pencil, Phone, Plus, Upload } from "lucide-react";
import { importPlan, restorePlanItems, savePlanItem, setPlanCheck, setPlanItemDeleted, setPlanItemDone, todayLocal } from "@/lib/local/repo";
import { matchPeople, parsePlanFile, type PlanFile } from "@/lib/plan/import";
import { mapsLink } from "@/lib/plan/ids";
import { isNow, packLabel, phoneIn, sortStops, stopDates, whoTicks } from "@/lib/plan/format";
import type { LocalMember, LocalPlanCheck, LocalPlanItem, LocalTrip, PackScope } from "@/lib/local/types";
import { Avatar, Segmented, Sheet, haptic, toast, useSubmit } from "./ui";

type View = "itinerary" | "packing" | "docs";
type Draft = Partial<LocalPlanItem> & { kind: LocalPlanItem["kind"] };


export function PlanPanel({ trip, members, items, checks }: {
  trip: LocalTrip; members: LocalMember[]; items: LocalPlanItem[]; checks: LocalPlanCheck[];
}) {
  const [view, setView] = useState<View>("itinerary");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [packFor, setPackFor] = useState<LocalPlanItem | null>(null);
  const [importing, setImporting] = useState<PlanFile | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const me = members.find((m) => m.isOwner);
  const live = useMemo(() => items.filter((i) => !i.deleted).sort((a, b) => a.position - b.position), [items]);
  const ticked = (itemId: string, memberId: string) => checks.some((c) => c.itemId === itemId && c.memberId === memberId && c.checked);
  const doneBy = (itemId: string) => checks.filter((c) => c.itemId === itemId && c.checked).map((c) => c.memberId);
  const nameOf = (id: string) => (members.find((m) => m.id === id)?.isOwner ? "You" : members.find((m) => m.id === id)?.displayName ?? "Someone");
  const memberIds = members.map((m) => m.id);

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

  const fileInput = (
    <input ref={fileRef} type="file" accept="application/json,.json" className="hidden" aria-label="Plan file to import"
      onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onFile(f); }} />
  );

  if (live.length === 0) {
    return (
      <div className="card p-5">
        <p className="display text-[20px] font-bold">Plan the trip together</p>
        <p className="mt-1 text-[14px] text-muted">Stops and places to see, where you&apos;re staying, a packing list and documents. Friends can tick things off and add ideas from their link.</p>
        <div className="mt-4 grid gap-2">
          <button className="btn btn-primary" onClick={() => fileRef.current?.click()}><Upload size={16} /> Import a plan file</button>
          <button className="btn btn-quiet" onClick={() => setDraft({ kind: "base", startsOn: trip.startDate, endsOn: trip.endDate })}><Plus size={16} /> Add the first stop</button>
        </div>
        {fileInput}
        <ImportSheet plan={importing} onClose={() => setImporting(null)} trip={trip} members={members} />
        <ItemSheet draft={draft} onClose={() => setDraft(null)} trip={trip} members={members} />
      </div>
    );
  }

  const bases = sortStops(live.filter((i) => i.kind === "base"));
  const under = (id: string, kind: LocalPlanItem["kind"]) => live.filter((i) => i.parentId === id && i.kind === kind);
  const ideas = live.filter((i) => i.kind === "idea" && !i.parentId);
  const packs = live.filter((i) => i.kind === "pack");
  const tips = live.filter((i) => i.kind === "note");
  const docs = live.filter((i) => i.kind === "doc");
  const mine = me ? packs.filter((p) => whoTicks(p, memberIds)?.includes(me.id)) : [];
  const minePacked = me ? mine.filter((p) => ticked(p.id, me.id)).length : 0;
  const today = todayLocal();

  return (
    <div className="space-y-4">
      <Segmented<View> label="Plan sections" value={view} onChange={setView}
        options={[{ value: "itinerary", label: "Itinerary" }, { value: "packing", label: "Packing" }, { value: "docs", label: "Docs & stays" }]} />
      {fileInput}

      {view === "itinerary" ? (
        <>
          {bases.map((b) => {
            const stay = under(b.id, "stay")[0];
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
                {b.note ? <p className="mt-2 text-[14px] text-muted">{b.note}</p> : null}

                {stay ? (
                  <StayCard stay={stay} base={b} onEdit={() => setDraft(stay)} />
                ) : (
                  <button className="mt-3 flex w-full items-center gap-2 rounded-xl border border-dashed border-line px-3 py-2.5 text-[14px] text-brand"
                    onClick={() => setDraft({ kind: "stay", parentId: b.id, startsOn: b.startsOn, endsOn: b.endsOn })}>
                    <BedDouble size={16} /> Add where you&apos;re staying
                  </button>
                )}

                {areas.map((area) => (
                  <div key={area}>
                    {areas.length > 1 || area !== b.title ? <p className="mt-4 mb-1 text-[13px] font-semibold text-muted">{area}</p> : <div className="mt-3" />}
                    <ul>
                      {places.filter((p) => (p.area ?? b.title) === area).map((p) => (
                        <PlaceRow key={p.id} item={p} done={doneBy(p.id).length > 0} by={doneBy(p.id).map(nameOf)} addedBy={p.addedBy ? nameOf(p.addedBy) : null}
                          onToggle={() => toggleGroup(p)} onEdit={() => setDraft(p)} />
                      ))}
                    </ul>
                  </div>
                ))}
                <QuickAddRow placeholder={`Add a place in ${b.title}`} onAdd={(title) => savePlanItem({ tripId: trip.id, kind: "place", parentId: b.id, area: areas.length === 1 ? areas[0] : b.title, title })} />
              </section>
            );
          })}

          <section className="card p-4" aria-label="Ideas">
            <p className="display flex items-center gap-2 text-[17px] font-bold"><Lightbulb size={17} className="text-[var(--accent)]" /> Ideas</p>
            <ul className="mt-2">
              {ideas.map((p) => (
                <PlaceRow key={p.id} item={p} done={doneBy(p.id).length > 0} by={doneBy(p.id).map(nameOf)} addedBy={p.addedBy ? nameOf(p.addedBy) : null}
                  onToggle={() => toggleGroup(p)} onEdit={() => setDraft(p)} />
              ))}
            </ul>
            <QuickAddRow placeholder="Add an idea" onAdd={(title) => savePlanItem({ tripId: trip.id, kind: "idea", title })} />
          </section>
          <button className="btn btn-quiet w-full" onClick={() => setDraft({ kind: "base", startsOn: bases.at(-1)?.endsOn ?? trip.startDate, endsOn: null })}><Plus size={16} /> Add a stop</button>
        </>
      ) : view === "packing" ? (
        <>
          {me && mine.length ? (
            <div className="card p-4">
              <p className="text-[15px]"><span className="font-semibold">You&apos;ve packed {minePacked} of {mine.length}</span></p>
              <div className={`meter mt-2 ${minePacked === mine.length ? "" : "is-tight"}`} role="meter" aria-label="Your packing" aria-valuemin={0} aria-valuemax={mine.length} aria-valuenow={minePacked}>
                <span style={{ width: `${(minePacked / mine.length) * 100}%` }} />
              </div>
            </div>
          ) : null}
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
          {bases.some((b) => under(b.id, "stay").length) ? (
            <section className="card p-4" aria-label="Where we're staying">
              <p className="display mb-2 text-[17px] font-bold">Where we&apos;re staying</p>
              <ul className="space-y-3">
                {bases.map((b) => under(b.id, "stay").map((s) => (
                  <li key={s.id} className="flex items-start gap-3">
                    <BedDouble size={17} className="mt-0.5 shrink-0 text-brand" />
                    <button className="min-w-0 flex-1 text-left" onClick={() => setDraft(s)}>
                      <span className="block font-semibold">{s.title} <span className="font-normal text-muted">· {b.title}</span></span>
                      <span className="block text-[13px] text-muted">{stopDates(s)}</span>
                      {s.note ? <span className="block whitespace-pre-line text-[13px] text-muted">{s.note}</span> : null}
                    </button>
                    {s.url ? <a className="grid size-9 shrink-0 place-items-center rounded-lg border border-line" href={s.url} target="_blank" rel="noreferrer" aria-label="Open the booking"><ExternalLink size={15} /></a> : null}
                  </li>
                )))}
              </ul>
            </section>
          ) : null}
          {docs.map((d) => (
            <section key={d.id} className="card p-4">
              <div className="flex items-start gap-2">
                <FileText size={17} className="mt-1 shrink-0 text-brand" />
                <p className="display min-w-0 flex-1 text-[17px] font-bold">{d.title}</p>
                <button className="grid size-9 place-items-center rounded-full border border-line" onClick={() => setDraft(d)} aria-label={`Edit ${d.title}`}><Pencil size={14} /></button>
              </div>
              {d.note ? <p className="mt-2 whitespace-pre-line text-[14px]">{d.note}</p> : null}
              {d.url ? <a className="btn btn-quiet mt-3 w-full" href={d.url} target="_blank" rel="noreferrer"><ExternalLink size={15} /> Open</a> : null}
            </section>
          ))}
          <button className="btn btn-quiet w-full" onClick={() => setDraft({ kind: "doc" })}><Plus size={16} /> Add a document</button>
          <p className="px-1 text-[12px] text-muted">
            Friends see these on their link. Link files in Google Drive instead of typing passport or ID numbers here: a Drive link only opens for people the file is shared with.
          </p>
        </>
      )}

      <button className="btn btn-ghost w-full text-[13px] text-muted" onClick={() => fileRef.current?.click()}><Upload size={14} /> Import a plan file</button>

      <ItemSheet draft={draft} onClose={() => setDraft(null)} trip={trip} members={members} />
      <PackSheet item={packFor} onClose={() => setPackFor(null)} trip={trip} members={members} checks={checks} />
      <ImportSheet plan={importing} onClose={() => setImporting(null)} trip={trip} members={members} />
    </div>
  );
}

function StayCard({ stay, base, onEdit }: { stay: LocalPlanItem; base: LocalPlanItem; onEdit: () => void }) {
  const [open, setOpen] = useState(false);
  const [first, ...rest] = (stay.note ?? "").split("\n");
  const phone = phoneIn(stay.note);
  const chip = "btn btn-quiet min-h-0 gap-1.5 bg-card px-3 py-1.5 text-[13px]";
  return (
    <div className="mt-3 rounded-xl bg-sunken p-3">
      <button className="flex w-full items-start gap-2.5 text-left" onClick={onEdit} aria-label={`Edit ${stay.title}`}>
        <BedDouble size={18} className="mt-0.5 shrink-0 text-brand" />
        <span className="min-w-0">
          <span className="block font-semibold">{stay.title}</span>
          {first ? <span className="block text-[13px] text-muted">{first}</span> : null}
        </span>
      </button>
      <div className="mt-2.5 flex flex-wrap gap-2">
        {phone ? <a className={chip} href={`tel:${phone}`} aria-label={`Call the host of ${stay.title}`}><Phone size={14} /> Call host</a> : null}
        <a className={chip} href={mapsLink(stay.title, first || base.title)} target="_blank" rel="noreferrer" aria-label={`${stay.title} on the map`}><MapPin size={14} /> Map</a>
        {stay.url ? <a className={chip} href={stay.url} target="_blank" rel="noreferrer" aria-label="Open the booking"><ExternalLink size={14} /> Booking</a> : null}
        {rest.length ? <button type="button" className={chip} style={{ fontSize: 13 }} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide details" : "Details"}</button> : null}
      </div>
      {open && rest.length ? <p className="mt-2.5 whitespace-pre-line text-[13px]">{rest.join("\n")}</p> : null}
    </div>
  );
}

function TickButton({ checked, label, onClick }: { checked: boolean; label: string; onClick: () => void }) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} aria-label={label} className="-m-2 shrink-0 p-2" onClick={onClick}>
      <span className="tick" aria-hidden>{checked ? <Check size={16} strokeWidth={3} /> : null}</span>
    </button>
  );
}

function PlaceRow({ item, done, by, addedBy, onToggle, onEdit }: {
  item: LocalPlanItem; done: boolean; by: string[]; addedBy: string | null; onToggle: () => void; onEdit: () => void;
}) {
  return (
    <li className="flex items-center gap-3 py-1.5">
      <TickButton checked={done} label={`Done: ${item.title}`} onClick={onToggle} />
      <button className="min-w-0 flex-1 text-left" onClick={onEdit}>
        <span className={`block ${done ? "text-muted line-through" : ""}`}>{item.title}</span>
        {(item.note || addedBy || (done && by.length)) ? (
          <span className="block text-[12px] text-muted">{[item.note, addedBy ? `added by ${addedBy}` : null, done && by.length ? `ticked by ${by.join(", ")}` : null].filter(Boolean).join(" · ")}</span>
        ) : null}
      </button>
      <a className="grid size-9 shrink-0 place-items-center rounded-lg text-muted" href={item.url ?? mapsLink(item.title, item.area)} target="_blank" rel="noreferrer" aria-label={`${item.title} on the map`}>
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

function ItemSheet({ draft, onClose, trip, members }: { draft: Draft | null; onClose: () => void; trip: LocalTrip; members: LocalMember[] }) {
  const [title, setTitle] = useState("");
  const [note, setNote] = useState("");
  const [url, setUrl] = useState("");
  const [area, setArea] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [scope, setScope] = useState<PackScope>("each");
  const [assignees, setAssignees] = useState<string[]>([]);
  const [busy, submit] = useSubmit();
  useEffect(() => {
    if (!draft) return;
    setTitle(draft.title ?? ""); setNote(draft.note ?? ""); setUrl(draft.url ?? ""); setArea(draft.area ?? "");
    setStart(draft.startsOn ?? ""); setEnd(draft.endsOn ?? ""); setScope(draft.scope ?? "each"); setAssignees(draft.assigneeIds ?? []);
  }, [draft]);
  if (!draft) return null;
  const k = draft.kind;
  const urlOk = !url.trim() || /^https?:\/\//.test(url.trim());
  const datesOk = !start || !end || end >= start;
  const save = () => submit(async () => {
    await savePlanItem({
      id: draft.id, tripId: trip.id, kind: k, parentId: draft.parentId ?? null, title, note, url,
      area: k === "place" ? area : draft.area ?? null,
      startsOn: k === "base" || k === "stay" ? start || null : draft.startsOn ?? null,
      endsOn: k === "base" || k === "stay" ? end || null : draft.endsOn ?? null,
      scope: k === "pack" ? scope : null, assigneeIds: k === "pack" && scope !== "each" ? assignees : [],
    });
    toast(draft.id ? "Saved" : `Added ${title.trim()}`);
    onClose();
  });
  function remove() {
    if (!draft?.id) return;
    const title = draft.title;
    void setPlanItemDeleted(draft.id, true).then((ids) => {
      toast(`Removed ${title}`, { label: "Undo", run: () => void restorePlanItems(ids) });
    });
    onClose();
  }
  const titleLabel = k === "base" ? "Where (town or area)" : k === "stay" ? "Name of the place" : "Name";
  return (
    <Sheet open onClose={onClose} title={draft.id ? `Edit ${KIND_TITLE[k].toLowerCase()}` : `Add ${KIND_TITLE[k].toLowerCase()}`}
      footer={<button className="btn btn-primary w-full" disabled={!title.trim() || !urlOk || !datesOk || busy} onClick={() => void save()}>{draft.id ? "Save" : "Add"}</button>}>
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
      {k === "pack" ? (<>
        <p className="label mt-4">Who packs it</p>
        <Segmented<PackScope> label="Who packs it" value={scope} onChange={setScope}
          options={[{ value: "each", label: "Everyone" }, { value: "shared", label: "One for all" }, { value: "some", label: "Some people" }]} />
        {scope !== "each" ? (<>
          <p className="mt-2 text-[13px] text-muted">{scope === "shared" ? "Who's bringing it for the group?" : "Who needs it? Leave empty for \"whoever needs it\"."}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {members.filter((m) => !m.deleted).map((m) => (
              <button key={m.id} type="button" className="chip" aria-pressed={assignees.includes(m.id)}
                onClick={() => setAssignees(assignees.includes(m.id) ? assignees.filter((x) => x !== m.id) : scope === "shared" ? [m.id] : [...assignees, m.id])}>
                <Avatar name={m.displayName} id={m.id} size={20} /> {m.isOwner ? "You" : m.displayName}
              </button>
            ))}
          </div>
        </>) : null}
      </>) : null}
      {k !== "note" ? (<>
        <label className="label mt-4" htmlFor="pi-note">{k === "stay" ? "Address and details" : "Note"}</label>
        <textarea id="pi-note" className="field min-h-[80px]" maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)}
          placeholder={k === "stay" ? "Address, check-in time, host's number" : k === "doc" ? "Policy number, helpline, what to carry" : "Optional"} />
        <label className="label mt-4" htmlFor="pi-url">{k === "stay" ? "Booking link" : "Link"} (optional)</label>
        <input id="pi-url" className="field" inputMode="url" autoCapitalize="none" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://" />
        {!urlOk ? <p className="mt-1 text-[13px] text-danger">Links start with https://</p> : null}
        {k === "doc" || k === "stay" ? <p className="mt-1 text-[13px] text-muted">A Google Drive link works well: it only opens for people the file is shared with.</p> : null}
      </>) : null}
      {!datesOk ? <p className="mt-1 text-[13px] text-danger">The end date is before the start date.</p> : null}
      {draft.id ? <button className="btn btn-danger mt-6 w-full" onClick={remove}>Remove{k === "base" ? " this stop and everything in it" : ""}</button> : null}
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

function ImportSheet({ plan, onClose, trip, members }: { plan: PlanFile | null; onClose: () => void; trip: LocalTrip; members: LocalMember[] }) {
  const [addPeople, setAddPeople] = useState(true);
  const [busy, submit] = useSubmit();
  if (!plan) return null;
  const { missing } = matchPeople(plan, members);
  const places = plan.itinerary.reduce((n, b) => n + b.areas.reduce((m, a) => m + a.places.length, 0), 0);
  const run = () => submit(async () => {
    const r = await importPlan(trip.id, plan, addPeople);
    toast(`Added ${r.items} plan items${r.people ? ` and ${r.people} people` : ""}.`);
    onClose();
  });
  return (
    <Sheet open onClose={onClose} title={`Import ${plan.title ?? "plan"}`}
      footer={<button className="btn btn-primary w-full" disabled={busy} onClick={() => void run()}>Import</button>}>
      <ul className="space-y-1 text-[15px]">
        <li>{plan.itinerary.length} stops, {places} places to see{plan.itinerary.some((b) => b.stay) ? ", stays" : ""}</li>
        <li>{plan.checklist.length} things on the packing list</li>
        {plan.ideas.length ? <li>{plan.ideas.length} ideas</li> : null}
        {plan.documents.length ? <li>{plan.documents.length} documents: {plan.documents.map((d) => d.title).join(", ")}</li> : null}
      </ul>
      {missing.length ? (
        <label className="mt-4 flex items-start gap-3 rounded-xl bg-sunken p-3 text-[14px]">
          <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[var(--brand)]" checked={addPeople} onChange={(e) => setAddPeople(e.target.checked)} />
          <span>Add {missing.length} {missing.length === 1 ? "person" : "people"} who aren&apos;t in this trip yet: {missing.join(", ")}</span>
        </label>
      ) : <p className="mt-4 text-[14px] text-muted">Everyone in the plan is already in this trip.</p>}
      <p className="mt-3 text-[13px] text-muted">This adds to anything already in the plan. Nothing touches expenses or balances.</p>
    </Sheet>
  );
}
