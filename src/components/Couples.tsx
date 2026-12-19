"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Heart, ListPlus, Trash2, X } from "lucide-react";
import { TickButton } from "./PlanBits";
import { toast, useOnline, useSubmit } from "./ui";
import { couplesKey, groupBySection, nextPosition, parseCoupleList, type Couple, type CoupleChange, type CoupleItem, type CoupleSpace } from "@/lib/couples";
import { setMeta } from "@/lib/local/db";
import type { LocalMember } from "@/lib/local/types";

/* ------------------------------------------------------------------ data */

type Loaded = { enabled: boolean; space: CoupleSpace | null; couples?: Couple[]; offline?: boolean };
type Sender = (change: CoupleChange) => Promise<CoupleSpace>;

const cacheKey = (k: string) => `nl-couple:${k}`;
function readCache(k: string): CoupleSpace | null {
  try { const v = localStorage.getItem(cacheKey(k)); return v ? (JSON.parse(v) as CoupleSpace) : null; } catch { return null; }
}
function writeCache(k: string, s: CoupleSpace | null) {
  try { if (s) localStorage.setItem(cacheKey(k), JSON.stringify(s)); else localStorage.removeItem(cacheKey(k)); } catch { /* storage off */ }
}

async function getJson(url: string, init?: RequestInit) {
  const res = await fetch(url, { cache: "no-store", ...init });
  const j = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) throw new Error(typeof j.error === "string" ? j.error : "Couldn't reach the server. Try again.");
  return j;
}

/**
 * Shared loader: online → server, and keep a copy on this phone; offline → that copy, read-only.
 * `key` identifies whose copy it is (trip + person) so two people on one phone don't mix.
 */
function useCoupleData(key: string | null, load: () => Promise<Loaded>, deps: unknown[]) {
  const online = useOnline();
  const [data, setData] = useState<Loaded | null>(null);
  const refresh = useCallback(async () => {
    if (!key) return;
    if (!navigator.onLine) { const c = readCache(key); setData(c ? { enabled: true, space: c, offline: true } : null); return; }
    try {
      const d = await load();
      setData(d);
      writeCache(key, d.enabled ? d.space : null);
    } catch {
      const c = readCache(key);
      setData(c ? { enabled: true, space: c, offline: true } : null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ...deps]);
  useEffect(() => { void refresh(); }, [refresh, online]);
  const setSpace = (s: CoupleSpace | null) => { setData((d) => (d ? { ...d, space: s, offline: false } : d)); if (key) writeCache(key, s); };
  const setCouples = (c: Couple[]) => setData((d) => (d ? { ...d, couples: c } : d));
  return { data, refresh, setSpace, setCouples };
}

/** For the signed-in owner or organiser. */
export function useAccountCouples(tripId: string, meId: string | null, enabled: boolean) {
  const r = useCoupleData(enabled && meId ? `${tripId}:${meId}` : null, async () => {
    const j = await getJson(`/api/couples?trip=${tripId}`);
    const couples = (j.couples as Couple[] | undefined) ?? [];
    if (j.enabled === true) void setMeta(couplesKey(tripId), couples); // who pays whom uses it (v20)
    return { enabled: j.enabled === true, space: (j.space as CoupleSpace | null) ?? null, couples };
  }, [tripId]);
  const post = async (body: Record<string, unknown>) => getJson("/api/couples", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ trip: tripId, ...body }) });
  const send: Sender = async (change) => { const j = await post({ action: "change", change }); return j.space as CoupleSpace; };
  const setCouples = (c: Couple[]) => { r.setCouples(c); void setMeta(couplesKey(tripId), c); };
  return { ...r, setCouples, post, send };
}

/** For a friend on the trip link (signed in with their date of birth). */
export function useFriendCouple(token: string, meId: string | null, auth: { k: string } | { s: string } | null) {
  const q = auth ? ("k" in auth ? `&k=${encodeURIComponent(auth.k)}` : `&s=${encodeURIComponent(auth.s)}`) : "";
  const r = useCoupleData(meId ? `${token}:${meId}` : null, async () => {
    const j = await getJson(`/g/${token}/couple?p=${meId}${q}`);
    return { enabled: j.enabled === true, space: (j.space as CoupleSpace | null) ?? null };
  }, [token, meId, q]);
  const send: Sender = async (change) => {
    const j = await getJson(`/g/${token}/couple`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ memberId: meId, change, ...(auth ?? {}) }) });
    return j.space as CoupleSpace;
  };
  return { ...r, send };
}

/* ------------------------------------------------------------------ the space */

const newId = () => (crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (Number(c) ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (Number(c) / 4)))).toString(16)));

/** The couple's private checklist: sections (days) with items to tick, add, rename or remove. */
export function CoupleSpaceView({ title, space, offline, send, onSpace }: {
  title: string; space: CoupleSpace; offline?: boolean; send: Sender; onSpace: (s: CoupleSpace) => void;
}) {
  const online = useOnline() && !offline;
  const [busy, submit] = useSubmit();
  const [text, setText] = useState("");
  const [section, setSection] = useState<string | null>(null);
  const [newSection, setNewSection] = useState("");
  const [pasting, setPasting] = useState(false);
  const [paste, setPaste] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState("");
  const groups = useMemo(() => groupBySection(space.items), [space.items]);
  const sections = groups.map((g) => g.section);
  const chosen = section ?? sections[sections.length - 1] ?? "";
  const done = space.items.filter((i) => i.done).length;
  const parsed = useMemo(() => parseCoupleList(paste), [paste]);

  const run = (change: CoupleChange, optimistic?: CoupleSpace) => submit(async () => {
    const before = space;
    if (optimistic) onSpace(optimistic);
    try { onSpace(await send(change)); }
    catch (e) { onSpace(before); toast((e as Error).message); }
  });
  const save = (i: CoupleItem, patch: Partial<CoupleItem>) => {
    const next = { ...i, ...patch };
    return run({ op: "save", id: i.id, section: next.section, title: next.title, done: next.done, position: next.position },
      { ...space, items: space.items.map((x) => (x.id === i.id ? next : x)) });
  };
  const add = () => {
    const sec = (section === "__new" ? newSection : chosen).trim();
    const t = text.trim();
    if (!t) return;
    const item: CoupleItem = { id: newId(), section: sec, title: t, done: false, position: nextPosition(space.items, sec) };
    setText(""); if (section === "__new") { setSection(sec); setNewSection(""); }
    return run({ op: "save", ...item }, { ...space, items: [...space.items, item] });
  };
  const addMany = () => {
    const base = space.items.reduce((m, i) => Math.max(m, i.position), -1) + 10;
    const items = parsed.map((p, n) => ({ id: newId(), section: p.section, title: p.title, position: base + n * 10 }));
    setPasting(false); setPaste("");
    return run({ op: "add_many", items }, { ...space, items: [...space.items, ...items.map((i) => ({ ...i, done: false }))] });
  };

  return (
    <section aria-label="Your couple space" className="space-y-3">
      <div className="card p-4">
        <p className="flex items-center gap-2 text-[16px] font-bold"><Heart size={17} className="text-brand" /> {title}</p>
        <p className="mt-1 text-[13px] text-muted">Only the two of you see this. {space.items.length > 0 ? `${done} of ${space.items.length} done.` : "Add your plan: outfits, things to book, anything."}</p>
        {offline ? <p className="mt-2 rounded-lg bg-sunken p-2 text-[13px]">No signal: showing your last copy. Changes need signal.</p> : null}
      </div>

      {groups.map((g) => (
        <div key={g.section || "_"} className="card divide-y divide-[var(--border)]">
          <p className="px-4 py-2 text-[13px] font-semibold uppercase tracking-wide text-muted">{g.section || "Other"}</p>
          {g.items.map((i) => (
            <div key={i.id} className="flex items-center gap-3 px-4 py-2.5">
              <TickButton checked={i.done} label={`${i.done ? "Done" : "Not done"}: ${i.title}`} onClick={() => { if (online) void save(i, { done: !i.done }); }} />
              {editing === i.id ? (
                <form className="flex min-w-0 flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); const t = editText.trim(); setEditing(null); if (t && t !== i.title) void save(i, { title: t.slice(0, 140) }); }}>
                  <input className="field min-w-0 flex-1 py-1.5" autoFocus value={editText} maxLength={140} onChange={(e) => setEditText(e.target.value)} aria-label={`Rename ${i.title}`} onBlur={(e) => e.currentTarget.form?.requestSubmit()} />
                </form>
              ) : (
                <button type="button" className={`min-w-0 flex-1 text-left text-[15px] ${i.done ? "text-muted line-through" : ""}`} disabled={!online} onClick={() => { setEditing(i.id); setEditText(i.title); }}>{i.title}</button>
              )}
              <button type="button" className="-m-2 p-2 text-muted" aria-label={`Remove ${i.title}`} disabled={!online || busy} onClick={() => void run({ op: "delete", id: i.id }, { ...space, items: space.items.filter((x) => x.id !== i.id) })}><X size={16} /></button>
            </div>
          ))}
        </div>
      ))}

      {online ? (
        <div className="card p-4">
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void add(); }}>
            <input className="field min-w-0 flex-1" value={text} maxLength={140} onChange={(e) => setText(e.target.value)} placeholder="Add, e.g. Night dress 2" aria-label="New item" />
            <button className="btn btn-primary" disabled={!text.trim() || busy || (section === "__new" && !newSection.trim())}>Add</button>
          </form>
          <label className="label mt-3" htmlFor="couple-section">Under</label>
          <select id="couple-section" className="field" value={section ?? chosen} onChange={(e) => setSection(e.target.value)}>
            {sections.map((s) => <option key={s || "_"} value={s}>{s || "Other"}</option>)}
            {sections.length === 0 ? <option value="">Other</option> : null}
            <option value="__new">New section…</option>
          </select>
          {section === "__new" ? <input className="field mt-2" value={newSection} maxLength={60} onChange={(e) => setNewSection(e.target.value)} placeholder="e.g. Day 2 · Sunday" aria-label="New section name" /> : null}
          <div className="mt-3 flex gap-2">
            <button type="button" className="btn btn-quiet flex-1" onClick={() => setPasting((v) => !v)}><ListPlus size={16} /> Paste a list</button>
            {done > 0 ? <button type="button" className="btn btn-ghost flex-1" disabled={busy} onClick={() => void run({ op: "clear_done" }, { ...space, items: space.items.map((i) => ({ ...i, done: false })) })}>Untick all</button> : null}
          </div>
          {pasting ? (
            <div className="mt-3">
              <textarea className="field min-h-[160px]" value={paste} onChange={(e) => setPaste(e.target.value)} aria-label="Paste a list"
                placeholder={"Friday - airport dress\nSaturday\nBeachless dress 1\nNight dress 1\nDay 2 Sunday\n…"} />
              <p className="mt-1 text-[12px] text-muted">A line starting with a day (Friday, Day 2 Sunday) or ending with &quot;:&quot; starts a section. Every other line is one item.</p>
              <button type="button" className="btn btn-primary mt-2 w-full" disabled={parsed.length === 0 || parsed.length > 300 || busy} onClick={() => void addMany()}>
                {parsed.length ? `Add ${parsed.length} item${parsed.length === 1 ? "" : "s"} in ${new Set(parsed.map((p) => p.section)).size} section(s)` : "Add"}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

/* ------------------------------------------------------------------ pairing (People) */

/** Owner or organiser: pair people into couples. */
export function CouplesCard({ members, couples, post, onCouples }: {
  members: LocalMember[]; couples: Couple[]; post: (body: Record<string, unknown>) => Promise<Record<string, unknown>>; onCouples: (c: Couple[]) => void;
}) {
  const online = useOnline();
  const [busy, submit] = useSubmit();
  const [a, setA] = useState(""); const [b, setB] = useState("");
  const [error, setError] = useState<string | null>(null);
  const name = (id: string) => { const m = members.find((x) => x.id === id); return m ? (m.isOwner ? `${m.displayName} (you)` : m.displayName) : "Someone"; };
  const paired = new Set(couples.flatMap((c) => c.members));
  const free = members.filter((m) => !paired.has(m.id));
  const act = (body: Record<string, unknown>, ok: string) => submit(async () => {
    setError(null);
    try { const j = await post(body); onCouples((j.couples as Couple[]) ?? []); toast(ok); setA(""); setB(""); }
    catch (e) { setError((e as Error).message); }
  });
  return (
    <section aria-label="Couples">
      <h2 className="display mb-2 text-[18px] font-bold">Couples</h2>
      <p className="mb-3 text-[14px] text-muted">Each couple gets a private space under Plan → Us: outfits, plans, anything. Only the two of them see it, here or on their link.</p>
      {couples.length > 0 ? (
        <ul className="card mb-3 divide-y divide-[var(--border)]">
          {couples.map((c) => (
            <li key={c.id} className="flex items-center gap-3 px-3 py-2">
              <Heart size={16} className="shrink-0 text-brand" />
              <span className="min-w-0 flex-1 truncate font-semibold">{c.members.map(name).join(" & ")}</span>
              <button className="btn btn-ghost min-h-0 px-3 py-1.5 text-[13px]" disabled={busy || !online} aria-label={`Unpair ${c.members.map(name).join(" and ")}`}
                onClick={() => { if (window.confirm(`Unpair ${c.members.map(name).join(" & ")}? Their private space is deleted too.`)) void act({ action: "unpair", couple: c.id }, "Unpaired"); }}>
                <Trash2 size={14} /> Unpair
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {free.length >= 2 ? (
        <div className="card p-4">
          <div className="grid grid-cols-2 gap-2">
            <select className="field" aria-label="First person" value={a} onChange={(e) => setA(e.target.value)}>
              <option value="">Pick one</option>
              {free.filter((m) => m.id !== b).map((m) => <option key={m.id} value={m.id}>{name(m.id)}</option>)}
            </select>
            <select className="field" aria-label="Second person" value={b} onChange={(e) => setB(e.target.value)}>
              <option value="">and…</option>
              {free.filter((m) => m.id !== a).map((m) => <option key={m.id} value={m.id}>{name(m.id)}</option>)}
            </select>
          </div>
          {error ? <p className="mt-2 text-[13px] text-danger" role="alert">{error}</p> : null}
          <button className="btn btn-primary mt-3 w-full" disabled={!a || !b || busy || !online} onClick={() => void act({ action: "pair", a, b }, "Couple added")}>
            <Heart size={16} /> {online ? "Pair them" : "Needs signal"}
          </button>
        </div>
      ) : error ? <p className="text-[13px] text-danger" role="alert">{error}</p> : null}
    </section>
  );
}
