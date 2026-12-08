"use client";
import { useEffect, useMemo, useState } from "react";
import { planItemFromRow } from "@/lib/local/rows";
import { mapsLink } from "@/lib/plan/ids";
import { isNow, packLabel, phoneIn, sortStops, stopDates, whoTicks } from "@/lib/plan/format";
import type { LocalPlanItem } from "@/lib/local/types";

type View = "itinerary" | "packing" | "docs";
type Check = { itemId: string; memberId: string; checked: boolean };
type Person = { id: string; name: string; isOwner: boolean };

/**
 * The plan on a friend's page. Anyone with the link can read it; on their own page (?p=) a friend
 * can tick places off, tick their own packing, and add places, ideas and things to pack.
 * Ticks are sent straight away; with no signal they're undone and the friend is told.
 */
export function GuestPlan({ token, meId, people, items: initialItems, checks: initialChecks, defaultView }: {
  token: string; meId: string | null; people: Person[]; items: LocalPlanItem[]; checks: Check[]; defaultView: View;
}) {
  const [view, setView] = useState<View>(defaultView);
  const [items, setItems] = useState(initialItems);
  const [checks, setChecks] = useState(initialChecks);
  const [msg, setMsg] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [today, setToday] = useState<string | null>(null);

  useEffect(() => {
    const d = new Date();
    setToday(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`);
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

  const live = useMemo(() => items.filter((i) => !i.deleted).sort((a, b) => a.position - b.position), [items]);
  const memberIds = people.map((p) => p.id);
  const nameOf = (id: string) => (id === meId ? "You" : people.find((p) => p.id === id)?.name.split(/\s+/)[0] ?? "Someone");
  const on = (itemId: string, memberId: string) => checks.some((c) => c.itemId === itemId && c.memberId === memberId && c.checked);
  const doneBy = (itemId: string) => checks.filter((c) => c.itemId === itemId && c.checked).map((c) => c.memberId);

  async function send(body: Record<string, unknown>): Promise<{ ok: boolean; row?: Record<string, unknown> | null; error?: string }> {
    try {
      const res = await fetch(`/g/${token}/plan`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, memberId: meId }) });
      const json = (await res.json().catch(() => null)) as { ok: boolean; row?: Record<string, unknown> | null; error?: string } | null;
      return json ?? { ok: false, error: "Couldn't save that. Try again." };
    } catch {
      return { ok: false, error: "No signal. That wasn't saved; try again when you're back online." };
    }
  }

  async function toggle(item: LocalPlanItem) {
    if (!meId) return;
    const group = item.kind !== "pack";
    const next = group ? doneBy(item.id).length === 0 : !on(item.id, meId);
    const before = checks;
    const set = (list: Check[]) => {
      // Unticking a place clears it for everyone, the same as on the server.
      const cleared = !next && group ? list.map((c) => (c.itemId === item.id ? { ...c, checked: false } : c)) : list;
      const rest = cleared.filter((c) => !(c.itemId === item.id && c.memberId === meId));
      return [...rest, { itemId: item.id, memberId: meId, checked: next }];
    };
    setChecks(set);
    setMsg(null);
    const r = await send({ action: "check", itemId: item.id, checked: next });
    if (!r.ok) { setChecks(before); setMsg(r.error ?? "Couldn't save that."); }
  }

  async function add(kind: "place" | "idea" | "pack", title: string, parentId?: string, area?: string | null): Promise<boolean> {
    setMsg(null);
    const r = await send({ action: "add", kind, title, parentId: parentId ?? null, area: area ?? null });
    if (!r.ok || !r.row) { setMsg(r.error ?? "Couldn't add that."); return false; }
    const row = planItemFromRow(r.row);
    setItems((list) => [...list.filter((x) => x.id !== row.id), row]);
    return true;
  }

  const bases = sortStops(live.filter((i) => i.kind === "base"));
  const under = (id: string, kind: LocalPlanItem["kind"]) => live.filter((i) => i.parentId === id && i.kind === kind);
  const ideas = live.filter((i) => i.kind === "idea" && !i.parentId);
  const packs = live.filter((i) => i.kind === "pack");
  const tips = live.filter((i) => i.kind === "note");
  const docs = live.filter((i) => i.kind === "doc");
  const stays = bases.flatMap((b) => under(b.id, "stay").map((s) => ({ s, b })));
  const mine = meId ? packs.filter((p) => whoTicks(p, memberIds)?.includes(meId)) : [];
  const minePacked = meId ? mine.filter((p) => on(p.id, meId)).length : 0;

  const views: Array<{ value: View; label: string }> = [
    { value: "itinerary", label: "Itinerary" },
    ...(packs.length || tips.length ? [{ value: "packing" as const, label: "Packing" }] : []),
    ...(stays.length || docs.length ? [{ value: "docs" as const, label: "Stays & docs" }] : []),
  ];

  return (
    <section className="mb-8" aria-label="Trip plan">
      <h2 className="display mb-2 text-[20px] font-bold">Trip plan</h2>
      {offline ? <p className="mb-3 rounded-xl border border-line bg-card p-3 text-[13px]" role="status">No signal. This is the plan from when you last opened the page; ticks need signal.</p> : null}
      {!meId ? <p className="mb-3 text-[13px] text-muted">Pick your name above to tick things off and add ideas.</p> : null}
      {views.length > 1 ? (
        <div role="tablist" aria-label="Plan sections" className="tabbar mb-3" style={{ gridTemplateColumns: `repeat(${views.length}, 1fr)` }}>
          {views.map((v) => (
            <button key={v.value} type="button" role="tab" aria-selected={view === v.value} className="tab" onClick={() => setView(v.value)}>{v.label}</button>
          ))}
        </div>
      ) : null}
      <p aria-live="polite" className={msg ? "mb-3 rounded-xl border border-line bg-card p-3 text-[13px] text-owe" : "sr-only"}>{msg ?? ""}</p>

      {view === "itinerary" || views.length === 1 ? (
        <div className="space-y-3">
          {bases.map((b) => {
            const stay = under(b.id, "stay")[0];
            const places = under(b.id, "place");
            const areas = [...new Set(places.map((p) => p.area ?? b.title))];
            const now = today ? isNow(b, today) : false;
            return (
              <div key={b.id} className={`card p-4 ${now ? "border-[var(--brand)]" : ""}`}>
                <p className="display text-[18px] font-bold">{b.title}{now ? <span className="ml-2 rounded-full bg-[var(--brand-soft)] px-2 py-0.5 align-middle text-[12px] font-semibold text-brand">Now</span> : null}</p>
                <p className="text-[13px] text-muted">{stopDates(b)}</p>
                {b.note ? <p className="mt-2 text-[14px] text-muted">{b.note}</p> : null}
                {stay ? <StayBlock stay={stay} base={b} /> : null}
                {areas.map((area) => (
                  <div key={area}>
                    {areas.length > 1 || area !== b.title ? <p className="mb-1 mt-4 text-[13px] font-semibold text-muted">{area}</p> : <div className="mt-3" />}
                    <ul>
                      {places.filter((p) => (p.area ?? b.title) === area).map((p) => (
                        <Row key={p.id} item={p} checked={doneBy(p.id).length > 0} canTick={!!meId} onToggle={() => void toggle(p)}
                          sub={[p.note, p.addedBy ? `added by ${nameOf(p.addedBy)}` : null].filter(Boolean).join(" · ")}
                          link={p.url ?? mapsLink(p.title, p.area)} linkLabel={`${p.title} on the map`} />
                      ))}
                    </ul>
                  </div>
                ))}
                {meId ? <AddRow placeholder={`Add a place in ${b.title}`} onAdd={(t) => add("place", t, b.id, areas.length === 1 ? areas[0] : null)} /> : null}
              </div>
            );
          })}
          {ideas.length || meId ? (
            <div className="card p-4">
              <p className="display text-[17px] font-bold">Ideas</p>
              <ul className="mt-1">
                {ideas.map((p) => (
                  <Row key={p.id} item={p} checked={doneBy(p.id).length > 0} canTick={!!meId} onToggle={() => void toggle(p)}
                    sub={[p.note, p.addedBy ? `added by ${nameOf(p.addedBy)}` : null].filter(Boolean).join(" · ")} />
                ))}
              </ul>
              {meId ? <AddRow placeholder="Add an idea" onAdd={(t) => add("idea", t)} /> : null}
            </div>
          ) : null}
        </div>
      ) : view === "packing" ? (
        <div className="space-y-3">
          {meId && mine.length ? (
            <div className="card p-4">
              <p className="text-[15px] font-semibold">You&apos;ve packed {minePacked} of {mine.length}</p>
              <div className={`meter mt-2 ${minePacked === mine.length ? "" : "is-tight"}`} role="meter" aria-label="Your packing" aria-valuemin={0} aria-valuemax={mine.length} aria-valuenow={minePacked}>
                <span style={{ width: `${(minePacked / mine.length) * 100}%` }} />
              </div>
            </div>
          ) : null}
          {tips.map((t) => <p key={t.id} className="rounded-xl border border-line bg-card p-3 text-[14px]">💡 {t.title}</p>)}
          <ul className="card divide-y divide-[var(--border)]">
            {packs.map((p) => {
              const who = whoTicks(p, memberIds);
              const mineToTick = !!meId && (who === null || who.includes(meId));
              const packedBy = memberIds.filter((id) => on(p.id, id));
              return (
                <li key={p.id} className="flex items-center gap-3 px-3 py-2.5">
                  {mineToTick ? <Tick checked={on(p.id, meId!)} label={p.scope === "shared" ? `I'm bringing ${p.title}` : `Packed ${p.title}`} onClick={() => void toggle(p)} /> : <span className="size-[26px] shrink-0" aria-hidden />}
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
          {stays.length ? (
            <div className="card p-4">
              <p className="display mb-1 text-[17px] font-bold">Where we&apos;re staying</p>
              {stays.map(({ s, b }) => <StayBlock key={s.id} stay={s} base={b} showBase />)}
            </div>
          ) : null}
          {docs.map((d) => (
            <div key={d.id} className="card p-4">
              <p className="display text-[17px] font-bold">{d.title}</p>
              {d.note ? <p className="mt-2 whitespace-pre-line text-[14px]">{d.note}</p> : null}
              {d.url ? <a className="btn btn-quiet mt-3 w-full" href={d.url} target="_blank" rel="noreferrer">Open</a> : null}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function StayBlock({ stay, base, showBase }: { stay: LocalPlanItem; base: LocalPlanItem; showBase?: boolean }) {
  const [first, ...rest] = (stay.note ?? "").split("\n");
  const phone = phoneIn(stay.note);
  const chip = "btn btn-quiet min-h-0 bg-card px-3 py-1.5 text-[13px]";
  return (
    <div className="mt-3 rounded-xl bg-sunken p-3">
      <p className="font-semibold">🛏 {stay.title}{showBase ? <span className="font-normal text-muted"> · {base.title}</span> : null}</p>
      {showBase ? <p className="text-[13px] text-muted">{stopDates(stay)}</p> : null}
      {first ? <p className="text-[13px] text-muted">{first}</p> : null}
      <div className="mt-2.5 flex flex-wrap gap-2">
        {phone ? <a className={chip} href={`tel:${phone}`}>Call host</a> : null}
        <a className={chip} href={mapsLink(stay.title, first || base.title)} target="_blank" rel="noreferrer">Map</a>
        {stay.url ? <a className={chip} href={stay.url} target="_blank" rel="noreferrer">Booking</a> : null}
      </div>
      {rest.length ? (showBase ? <p className="mt-2.5 whitespace-pre-line text-[13px]">{rest.join("\n")}</p> : (
        <details className="mt-2 text-[13px]"><summary className="cursor-pointer text-brand">Check-in, host and booking details</summary><p className="mt-1.5 whitespace-pre-line">{rest.join("\n")}</p></details>
      )) : null}
    </div>
  );
}

function Tick({ checked, label, onClick }: { checked: boolean; label: string; onClick: () => void }) {
  return (
    <button type="button" role="checkbox" aria-checked={checked} aria-label={label} className="-m-2 shrink-0 p-2" onClick={onClick}>
      <span className="tick" aria-hidden>{checked ? "✓" : null}</span>
    </button>
  );
}

function Row({ item, checked, canTick, onToggle, sub, link, linkLabel }: {
  item: LocalPlanItem; checked: boolean; canTick: boolean; onToggle: () => void; sub?: string; link?: string; linkLabel?: string;
}) {
  return (
    <li className="flex items-center gap-3 py-1.5">
      {canTick ? <Tick checked={checked} label={`Done: ${item.title}`} onClick={onToggle} /> : <span className={`tick shrink-0 ${checked ? "is-on" : ""}`} aria-label={checked ? "Done" : "Not done yet"} role="img">{checked ? "✓" : null}</span>}
      <span className="min-w-0 flex-1">
        <span className={`block ${checked ? "text-muted line-through" : ""}`}>{item.title}</span>
        {sub ? <span className="block text-[12px] text-muted">{sub}</span> : null}
      </span>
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
