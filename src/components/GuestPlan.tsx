"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { CoupleSpaceView, useFriendCouple } from "./Couples";
import { CloudDownload, FileText, Lock, Route } from "lucide-react";
import { planItemFromRow } from "@/lib/local/rows";
import { mapsLink } from "@/lib/plan/ids";
import { isNow, packLabel, sortStops, stopDates, todayInfo, whoTicks } from "@/lib/plan/format";
import { pinLink, pinOf, routeLink, type Pin } from "@/lib/plan/pins";
import { guestFileHref, type GuestAuth } from "@/lib/plan/fileinfo";
import type { LocalPlanItem } from "@/lib/local/types";
import { applyQueue, enqueue, queueKey, readQueue, writeQueue, type Queued } from "@/lib/plan/guestQueue";
import { AreaRouteLink, FileRow, NoteText, OnlyBadge, StayView, TickButton, TodayCard, TripCalendarButton, chip } from "./PlanBits";
import { saveTextFile } from "@/lib/share/device";
import { PinMap, PlanSearch } from "./PlanTools";
import { Search as SearchIcon } from "lucide-react";
import { VoteButton } from "./V14Bits";
import { applyVote, sortByVotes, type Votes } from "@/lib/plan/votes";
import { addressForTranslation, stayAddress, type DriverLangs } from "@/lib/plan/driver";

type View = "itinerary" | "packing" | "docs" | "map" | "us";
type Check = { itemId: string; memberId: string; checked: boolean };
type Person = { id: string; name: string; isOwner: boolean };

const localDay = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/**
 * The plan on a friend's page. Anyone with the link can read it; on their own page (?p=) a friend
 * can tick places off, tick their own packing, and add places, ideas and things to pack.
 * Documents marked for some people only reach this page once that person has signed in (date of
 * birth) or opened their own link (the server leaves the rest out). Ticks are sent straight away; with no signal they're undone and
 * the friend is told. Files opened once stay on the phone for no-signal moments.
 */
export function GuestPlan({ token, tripId, tripName, meId, auth, people, items: initialItems, checks: initialChecks, defaultView, verified, votes: initialVotes = {}, translations = {} }: {
  token: string; tripId: string; tripName: string; meId: string | null; auth: GuestAuth | null; verified: boolean;
  people: Person[]; items: LocalPlanItem[]; checks: Check[]; defaultView: View;
  /** v14: 👍 on ideas (idea id → who), and stay addresses in Sinhala/Tamil, both from the server. */
  votes?: Votes; translations?: Record<string, DriverLangs>;
}) {
  const [view, setView] = useState<View>(defaultView);
  // v17: this friend's couple space (migration 016), once they've signed in.
  const friendAuth = useMemo(() => (auth ? ("k" in auth ? { k: auth.k } : { s: auth.s }) : null), [auth]);
  const couple = useFriendCouple(token, verified ? meId : null, friendAuth);
  const coupleSpace = couple.data?.enabled ? couple.data.space : null;
  const partnerName = coupleSpace?.partnerId ? people.find((p) => p.id === coupleSpace.partnerId)?.name ?? "Your partner" : "";
  // What the server last said (refreshed live), plus this phone's changes still waiting for signal.
  const [baseItems, setBaseItems] = useState(initialItems);
  const [baseChecks, setBaseChecks] = useState(initialChecks);
  const [queue, setQueue] = useState<Queued[]>([]);
  const [sending, setSending] = useState(false);
  // Changes the server has accepted stay on screen until a refresh includes them: a refresh that
  // was already on its way can carry data from just before the change.
  const [confirmed, setConfirmed] = useState<Array<{ a: Queued; row?: LocalPlanItem; at: number }>>([]);
  useEffect(() => {
    setBaseItems(initialItems);
    setConfirmed((list) => list.filter((x) => Date.now() - x.at < 60_000 && (x.a.action !== "add" || !initialItems.some((i) => i.id === (x.row?.id ?? (x.a as { id: string }).id)))));
  }, [initialItems]);
  useEffect(() => {
    setBaseChecks(initialChecks);
    setConfirmed((list) => list.filter((x) => Date.now() - x.at < 60_000 && (x.a.action !== "check" || !initialChecks.some((c) => c.itemId === (x.a as { itemId: string }).itemId && c.memberId === meId && c.checked === (x.a as { checked: boolean }).checked))));
  }, [initialChecks, meId]);
  const qKey = meId ? queueKey(token, meId) : null;
  const withConfirmed = [...baseItems, ...confirmed.flatMap((x) => (x.row && !baseItems.some((i) => i.id === x.row!.id) ? [x.row] : []))];
  const { items, checks } = meId
    ? applyQueue(withConfirmed, baseChecks, [...confirmed.filter((x) => x.a.action === "check").map((x) => x.a), ...queue], meId, tripId)
    : { items: baseItems, checks: baseChecks };
  const votes = [...confirmed.map((x) => x.a), ...queue].reduce<Votes>((v, a) => (a.action === "vote" && meId ? applyVote(v, a.itemId, meId, a.vote) : v), initialVotes);
  const [msg, setMsg] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [today, setToday] = useState<string | null>(null);
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [searching, setSearching] = useState(false);

  const live = useMemo(() => items.filter((i) => !i.deleted).sort((a, b) => a.position - b.position), [items]);
  const fileItems = live.filter((i) => i.filePath);
  const href = (i: LocalPlanItem, dl = false) => guestFileHref(token, i, auth, dl);
  const hrefs = fileItems.map((i) => href(i));
  const hrefKey = hrefs.join("|");

  async function refreshSaved() {
    if (typeof caches === "undefined") return;
    try {
      const c = await caches.open("nl-guest");
      const hits = await Promise.all(hrefs.map(async (h) => ((await c.match(new URL(h, location.origin).toString())) ? h : null)));
      setSaved(new Set(hits.filter((x): x is string => !!x)));
    } catch { /* storage unavailable */ }
  }

  useEffect(() => {
    setToday(localDay());
    const sync = () => setOffline(!navigator.onLine);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    // Keep a copy of this page on the phone so the plan opens with no signal.
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").then(() => navigator.serviceWorker.ready).then(async () => {
        if (!navigator.onLine || !("caches" in window)) return;
        const cache = await caches.open("nl-guest");
        const assets = [...document.querySelectorAll<HTMLScriptElement>("script[src]")].map((x) => x.src)
          .concat([...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].map((x) => x.href))
          .filter((u) => new URL(u).origin === location.origin);
        await Promise.all([location.href, ...assets].map((u) => cache.add(u).catch(() => undefined)));
      }).catch(() => undefined);
    }
    return () => { window.removeEventListener("online", sync); window.removeEventListener("offline", sync); };
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void refreshSaved(); }, [hrefKey]);

  const memberIds = people.map((p) => p.id);
  const nameOf = (id: string) => (id === meId ? "You" : people.find((p) => p.id === id)?.name.split(/\s+/)[0] ?? "Someone");
  const on = (itemId: string, memberId: string) => checks.some((c) => c.itemId === itemId && c.memberId === memberId && c.checked);
  const doneBy = (itemId: string) => checks.filter((c) => c.itemId === itemId && c.checked).map((c) => c.memberId);

  async function send(body: Record<string, unknown>): Promise<{ ok: boolean; network?: boolean; row?: Record<string, unknown> | null; error?: string }> {
    try {
      const res = await fetch(`/g/${token}/plan`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, memberId: meId, ...(auth ? ("k" in auth ? { k: auth.k } : { s: auth.s }) : {}) }) });
      if (res.status >= 500) return { ok: false, network: true };
      const json = (await res.json().catch(() => null)) as { ok: boolean; row?: Record<string, unknown> | null; error?: string } | null;
      return json ?? { ok: false, network: true };
    } catch {
      return { ok: false, network: true };
    }
  }

  const flushing = useRef(false);
  /** Sends waiting changes in order. Stops at the first one that can't get through (no signal). */
  async function flush() {
    if (!qKey || flushing.current || !navigator.onLine) return;
    flushing.current = true;
    setSending(true);
    let sentAny = false;
    for (;;) {
      const q = readQueue(window.localStorage, qKey);
      const next = q[0];
      if (!next) break;
      const { qid: _qid, ...body } = next;
      const r = await send(body);
      if (r.network) break;
      const rest = readQueue(window.localStorage, qKey).filter((x) => x.qid !== next.qid);
      writeQueue(window.localStorage, qKey, rest);
      if (r.ok) {
        sentAny = true;
        const row = next.action === "add" && r.row ? planItemFromRow(r.row) : undefined;
        // A newer tick for the same item replaces an older confirmed one.
        setConfirmed((list) => [...list.filter((x) => !((next.action === "check" || next.action === "vote") && x.a.action === next.action && x.a.itemId === next.itemId)), { a: next, row, at: Date.now() }]);
      } else {
        setMsg(r.error ?? "One change couldn't be saved.");
      }
      setQueue(rest);
    }
    flushing.current = false;
    setSending(false);
    if (sentAny) window.dispatchEvent(new Event("nl:guest-sent"));
  }

  // Pick up changes waiting from last time, and send them whenever signal comes back.
  useEffect(() => {
    if (!qKey) return;
    setQueue(readQueue(window.localStorage, qKey));
    void flush();
    const again = () => void flush();
    window.addEventListener("online", again);
    const id = setInterval(again, 20000);
    return () => { window.removeEventListener("online", again); clearInterval(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [qKey]);

  function queueUp(a: Queued) {
    if (!qKey) return;
    const q = enqueue(readQueue(window.localStorage, qKey), a);
    writeQueue(window.localStorage, qKey, q);
    setQueue(q);
    setMsg(null);
    void flush();
  }

  function toggle(item: LocalPlanItem) {
    if (!meId) return;
    const group = item.kind !== "pack";
    const next = group ? doneBy(item.id).length === 0 : !on(item.id, meId);
    queueUp({ qid: crypto.randomUUID(), action: "check", itemId: item.id, checked: next, group });
  }

  function vote(item: LocalPlanItem) {
    if (!meId) return;
    queueUp({ qid: crypto.randomUUID(), action: "vote", itemId: item.id, vote: !(votes[item.id] ?? []).includes(meId) });
  }

  async function add(kind: "place" | "idea" | "pack", title: string, parentId?: string, area?: string | null): Promise<boolean> {
    queueUp({ qid: crypto.randomUUID(), action: "add", id: crypto.randomUUID(), kind, title: title.trim().slice(0, 120), parentId: parentId ?? null, area: area ?? null });
    return true;
  }

  async function saveAll() {
    setSaving(true);
    let ok = 0;
    for (const h of hrefs) {
      try { const r = await fetch(h, { cache: "no-store" }); if (r.ok) { await r.arrayBuffer(); ok++; } } catch { /* no signal */ }
    }
    setSaving(false);
    await refreshSaved();
    setMsg(ok === hrefs.length ? null : `Saved ${ok} of ${hrefs.length}. Try again with better signal.`);
  }

  const langsFor = (stay: LocalPlanItem) => { const a = addressForTranslation(stayAddress(stay.note)); return a ? translations[a] ?? null : null; };
  const bases = sortStops(live.filter((i) => i.kind === "base"));
  const under = (id: string, kind: LocalPlanItem["kind"]) => live.filter((i) => i.parentId === id && i.kind === kind);
  const stayOf = (baseId: string) => under(baseId, "stay")[0];
  const ideas = live.filter((i) => i.kind === "idea" && !i.parentId);
  const packs = live.filter((i) => i.kind === "pack");
  const tips = live.filter((i) => i.kind === "note");
  const docs = live.filter((i) => i.kind === "doc");
  const myDocs = docs.filter((d) => d.assigneeIds.length > 0);
  const groupDocs = docs.filter((d) => d.assigneeIds.length === 0);
  const stays = bases.flatMap((b) => under(b.id, "stay").map((s) => ({ s, b })));
  const mine = meId ? packs.filter((p) => whoTicks(p, memberIds)?.includes(meId)) : [];
  const minePacked = meId ? mine.filter((p) => on(p.id, meId)).length : 0;
  const route = routeLink(stays.map(({ s }) => pinOf(s)).filter((p): p is Pin => !!p));
  const info = today ? todayInfo(bases, today) : null;

  const views: Array<{ value: View; label: string }> = [
    { value: "itinerary", label: "Itinerary" },
    ...(coupleSpace ? [{ value: "us" as const, label: "Us" }] : []),
    ...(packs.length || tips.length ? [{ value: "packing" as const, label: "Packing" }] : []),
    ...(stays.length || docs.length ? [{ value: "docs" as const, label: "Docs" }] : []),
    ...(live.some((i) => pinOf(i)) ? [{ value: "map" as const, label: "Map" }] : []),
  ];
  const nowStop = today ? bases.find((b) => isNow(b, today)) ?? bases.find((b) => (b.startsOn ?? "") >= today) ?? bases[0] : bases[0];
  const nearPin = (nowStop && pinOf(stayOf(nowStop.id) ?? nowStop)) || stays.map(({ s }) => pinOf(s)).find(Boolean) || null;
  const meter = meId && mine.length ? (
    <div>
      <p className="text-[15px] font-semibold">You&apos;ve packed {minePacked} of {mine.length}</p>
      <div className={`meter mt-2 ${minePacked === mine.length ? "" : "is-tight"}`} role="meter" aria-label="Your packing" aria-valuemin={0} aria-valuemax={mine.length} aria-valuenow={minePacked}>
        <span style={{ width: `${(minePacked / mine.length) * 100}%` }} />
      </div>
    </div>
  ) : null;

  const docCard = (d: LocalPlanItem) => (
    <div key={d.id} className="card p-4" aria-label={d.title}>
      <div className="flex items-start gap-2">
        <FileText size={17} className="mt-1 shrink-0 text-brand" />
        <div className="min-w-0 flex-1">
          <p className="display text-[17px] font-bold">{d.title}</p>
          {d.assigneeIds.length ? <OnlyBadge names={d.assigneeIds.map(nameOf)} /> : null}
        </div>
      </div>
      {d.note ? <NoteText text={d.note} className="mt-2 text-[14px]" /> : null}
      {d.filePath ? <FileRow item={d} href={href(d)} downloadHref={href(d, true)} saved={saved.has(href(d))} /> : null}
      {d.url ? <a className="btn btn-quiet mt-3 w-full" href={d.url} target="_blank" rel="noreferrer">Open link</a> : null}
    </div>
  );

  return (
    <section className="mb-8" aria-label="Trip plan">
      <h2 className="display mb-2 text-[20px] font-bold">Trip plan</h2>
      {offline ? <p className="mb-3 rounded-xl border border-line bg-card p-3 text-[13px]" role="status">No signal. This is the plan from when you last opened the page. Your ticks and adds are kept on this phone and sent when you&apos;re back online.</p> : null}
      {queue.length ? (
        <p className="mb-3 rounded-xl bg-sunken p-3 text-[13px]" role="status" aria-label="Waiting to send">
          {queue.length === 1 ? "1 change" : `${queue.length} changes`} saved on this phone{offline ? ", waiting for signal." : sending ? ", sending…" : ", sending soon."}
        </p>
      ) : null}
      {!meId ? <p className="mb-3 text-[13px] text-muted">Tap your name at the top to tick things off and add ideas.</p> : null}
      {info ? <div className="mb-3"><TodayCard info={info} tripName={tripName} stayOf={stayOf} routeHref={route} extra={info.phase === "before" ? meter : null} /></div> : null}
      <button className="mb-3 flex w-full items-center gap-2 rounded-xl border border-line bg-card px-3 py-2.5 text-left text-[15px] text-muted" onClick={() => setSearching(true)}>
        <SearchIcon size={17} /> Search the trip or find a place
      </button>
      <PlanSearch open={searching} onClose={() => setSearching(false)} items={live} stops={bases} stayOf={stayOf} placesUrl={`/g/${token}/places`}
        near={nearPin} canAdd={!!meId}
        onAdd={(r, stopId) => { queueUp({ qid: crypto.randomUUID(), action: "add", id: crypto.randomUUID(), kind: stopId ? "place" : "idea", title: r.name.slice(0, 120), parentId: stopId, area: stopId ? bases.find((b) => b.id === stopId)?.title ?? null : null, lat: r.lat, lng: r.lng }); }} />
      {views.length > 1 ? (
        <div role="tablist" aria-label="Plan sections" className="tabbar mb-3" style={{ gridTemplateColumns: `repeat(${views.length}, 1fr)` }}>
          {views.map((v) => (
            <button key={v.value} type="button" role="tab" aria-selected={view === v.value} className="tab" onClick={() => setView(v.value)}>{v.label}</button>
          ))}
        </div>
      ) : null}
      <p aria-live="polite" className={msg ? "mb-3 rounded-xl border border-line bg-card p-3 text-[13px] text-owe" : "sr-only"}>{msg ?? ""}</p>

      {view === "us" && coupleSpace ? (
        <CoupleSpaceView title={`${partnerName} & you`} space={coupleSpace} offline={couple.data?.offline} send={couple.send} onSpace={couple.setSpace} />
      ) : view === "itinerary" || views.length === 1 ? (
        <div className="space-y-3">
          {route ? <a className="btn btn-quiet w-full" href={route} target="_blank" rel="noreferrer"><Route size={16} /> The whole route in Google Maps</a> : null}
          <TripCalendarButton tripName={tripName} stops={bases} stayOf={stayOf} save={saveTextFile} />
          {bases.map((b) => {
            const stay = stayOf(b.id);
            const places = under(b.id, "place");
            const areas = [...new Set(places.map((p) => p.area ?? b.title))];
            const now = today ? isNow(b, today) : false;
            return (
              <div key={b.id} className={`card p-4 ${now ? "border-[var(--brand)]" : ""}`}>
                <p className="display text-[18px] font-bold">{b.title}{now ? <span className="ml-2 rounded-full bg-[var(--brand-soft)] px-2 py-0.5 align-middle text-[12px] font-semibold text-brand">Now</span> : null}</p>
                <p className="text-[13px] text-muted">{stopDates(b)}</p>
                {b.note ? <NoteText text={b.note} className="mt-2 text-[14px] text-muted" /> : null}
                {stay ? <StayView stay={stay} base={b} tripName={tripName} driverLangs={langsFor(stay)} fileHref={stay.filePath ? href(stay) : null} downloadHref={stay.filePath ? href(stay, true) : null} /> : null}
                {areas.map((area) => {
                  const pins = places.filter((p) => (p.area ?? b.title) === area).map(pinOf).filter((p): p is Pin => !!p);
                  const routeHere = <AreaRouteLink stay={stay ? pinOf(stay) : null} places={pins} />;
                  return (
                  <div key={area}>
                    {areas.length > 1 || area !== b.title
                      ? <p className="mb-1 mt-4 flex flex-wrap items-baseline justify-between gap-x-2 text-[13px] font-semibold text-muted"><span>{area}</span>{routeHere}</p>
                      : <div className="mt-3">{routeHere}</div>}
                    <ul>
                      {places.filter((p) => (p.area ?? b.title) === area).map((p) => {
                        const pin = pinOf(p);
                        return (
                          <Row key={p.id} item={p} checked={doneBy(p.id).length > 0} canTick={!!meId} onToggle={() => void toggle(p)}
                            sub={[p.note, p.addedBy ? `added by ${nameOf(p.addedBy)}` : null].filter(Boolean).join(" · ")}
                            link={p.url ?? (pin ? pinLink(pin) : mapsLink(p.title, p.area))} linkLabel={`${p.title} on the map`} />
                        );
                      })}
                    </ul>
                  </div>
                  );
                })}
                {meId ? <AddRow placeholder={`Add a place in ${b.title}`} onAdd={(t) => add("place", t, b.id, areas.length === 1 ? areas[0] : null)} /> : null}
              </div>
            );
          })}
          {ideas.length || meId ? (
            <div className="card p-4">
              <p className="display text-[17px] font-bold">Ideas</p>
              <ul className="mt-1">
                {sortByVotes(ideas, votes).map((p) => (
                  <Row key={p.id} item={p} checked={doneBy(p.id).length > 0} canTick={!!meId} onToggle={() => void toggle(p)}
                    sub={[p.note, p.addedBy ? `added by ${nameOf(p.addedBy)}` : null].filter(Boolean).join(" · ")}
                    extra={<VoteButton title={p.title} voters={votes[p.id] ?? []} mine={!!meId && (votes[p.id] ?? []).includes(meId)} nameOf={nameOf} onToggle={meId ? () => vote(p) : undefined} />} />
                ))}
              </ul>
              {meId ? <AddRow placeholder="Add an idea" onAdd={(t) => add("idea", t)} /> : null}
            </div>
          ) : null}
        </div>
      ) : view === "map" ? (
        <PinMap items={live} stops={bases} stayOf={stayOf} stopFirst={today ? bases.find((b) => isNow(b, today))?.id ?? null : null} />
      ) : view === "packing" ? (
        <div className="space-y-3">
          {meter ? <div className="card p-4">{meter}</div> : null}
          {tips.map((t) => <p key={t.id} className="rounded-xl border border-line bg-card p-3 text-[14px]">💡 {t.title}</p>)}
          <ul className="card divide-y divide-[var(--border)]">
            {packs.map((p) => {
              const who = whoTicks(p, memberIds);
              const mineToTick = !!meId && (who === null || who.includes(meId));
              const packedBy = memberIds.filter((id) => on(p.id, id));
              return (
                <li key={p.id} className="flex items-center gap-3 px-3 py-2.5">
                  {mineToTick ? <TickButton checked={on(p.id, meId!)} label={p.scope === "shared" ? `I'm bringing ${p.title}` : `Packed ${p.title}`} onClick={() => void toggle(p)} /> : <span className="size-[26px] shrink-0" aria-hidden />}
                  <span className="min-w-0 flex-1">
                    <span className={`block ${meId && on(p.id, meId) ? "text-muted line-through" : ""}`}>{p.title}</span>
                    {p.note ? <span className="block text-[12px] text-muted">{p.note}</span> : null}
                  </span>
                  <span className="shrink-0 rounded-full border border-line px-2.5 py-1 text-[12px] font-semibold text-muted">{packLabel(p, memberIds, packedBy, nameOf)}</span>
                </li>
              );
            })}
          </ul>
          {meId ? <AddRow placeholder="Add something everyone should pack" onAdd={(t) => add("pack", t)} /> : null}
        </div>
      ) : (
        <div className="space-y-3">
          {fileItems.length ? (
            <div className="card flex items-center gap-3 p-3">
              <CloudDownload size={20} className="shrink-0 text-brand" />
              <p className="min-w-0 flex-1 text-[14px]">
                <span className="font-semibold">{saved.size} of {fileItems.length} {fileItems.length === 1 ? "file" : "files"} saved on this phone</span>
                <span className="block text-[12px] text-muted">Saved files open with no signal.</span>
              </p>
              <button className={chip} style={{ fontSize: 13 }} disabled={offline || saving || saved.size === fileItems.length} onClick={() => void saveAll()}>
                {saving ? "Saving…" : saved.size === fileItems.length ? "All saved" : "Save all"}
              </button>
            </div>
          ) : null}
          {myDocs.length ? (
            <div className="space-y-3" aria-label="Your documents">
              <p className="flex items-center gap-1.5 px-1 text-[13px] font-semibold text-muted"><Lock size={13} /> Only you{myDocs.some((d) => d.assigneeIds.length > 1) ? " and a few others" : ""} can open these</p>
              {myDocs.map(docCard)}
            </div>
          ) : !meId ? (
            <p className="rounded-xl border border-line bg-card p-3 text-[13px] text-muted">Your own documents (like your ETA) show here once you tap your name at the top and type your date of birth.</p>
          ) : null}
          {groupDocs.map(docCard)}
          {stays.length ? (
            <div className="card p-4">
              <p className="display text-[17px] font-bold">Where we&apos;re staying</p>
              {route ? <a className="mt-1 inline-flex items-center gap-1.5 text-[14px] font-semibold text-brand" href={route} target="_blank" rel="noreferrer"><Route size={15} /> Route through all stays</a> : null}
              {stays.map(({ s, b }) => <StayView key={s.id} stay={s} base={b} tripName={tripName} showBase defaultOpen driverLangs={langsFor(s)} fileHref={s.filePath ? href(s) : null} downloadHref={s.filePath ? href(s, true) : null} />)}
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}

function Row({ item, checked, canTick, onToggle, sub, link, linkLabel, extra }: {
  item: LocalPlanItem; checked: boolean; canTick: boolean; onToggle: () => void; sub?: string; link?: string; linkLabel?: string; extra?: React.ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 py-1.5">
      {canTick ? <TickButton checked={checked} label={`Done: ${item.title}`} onClick={onToggle} /> : <span className={`tick shrink-0 ${checked ? "is-on" : ""}`} aria-label={checked ? "Done" : "Not done yet"} role="img">{checked ? "✓" : null}</span>}
      <span className="min-w-0 flex-1">
        <span className={`block ${checked ? "text-muted line-through" : ""}`}>{item.title}</span>
        {sub ? <span className="block text-[12px] text-muted">{sub}</span> : null}
      </span>
      {extra}
      {link ? <a className="shrink-0 rounded-lg px-2 py-1 text-[13px] text-brand" href={link} target="_blank" rel="noreferrer" aria-label={linkLabel}>Map</a> : null}
    </li>
  );
}

function AddRow({ placeholder, onAdd }: { placeholder: string; onAdd: (title: string) => Promise<boolean> }) {
  const [v, setV] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form className="mt-2 flex gap-2" onSubmit={async (e) => {
      e.preventDefault();
      const t = v.trim();
      if (!t || busy) return;
      setBusy(true);
      if (await onAdd(t)) setV("");
      setBusy(false);
    }}>
      <input className="field min-w-0 flex-1" value={v} maxLength={120} onChange={(e) => setV(e.target.value)} placeholder={placeholder} aria-label={placeholder} enterKeyHint="done" />
      <button className="btn btn-quiet shrink-0 px-4" disabled={!v.trim() || busy}>{busy ? "…" : "Add"}</button>
    </form>
  );
}
