"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { isRealOwner, useTripRole } from "./TripRole";
import { v7 as uuidv7 } from "uuid";
import { FileText, Upload } from "lucide-react";
import { savePlanItem } from "@/lib/local/repo";
import { ACCEPT, forgetPlanFile, prepareFile, uploadPlanFile } from "@/lib/plan/files";
import { targetFor, type DocGroup, type DocType, type Target } from "@/lib/docs/classify";
import type { LocalMember, LocalPlanItem, LocalTrip } from "@/lib/local/types";
import { Sheet, toast, useSubmit } from "./ui";

/**
 * "Drop documents" (F2): pick ETAs, e-tickets, Airbnb confirmations and the Acko policy, even
 * several stapled into one PDF. The server reads them with Google Vision and says which pages are
 * whose; you check the list, change anything that's wrong, then File them: each group is cut out
 * of the PDF on this phone (pdf-lib), uploaded, and put on the right plan item. Filing again
 * replaces the file on the same item instead of adding a second one.
 */
type Row = DocGroup & { key: string; fileIdx: number; setDob: boolean };
type Picked = { file: File; bytes: ArrayBuffer; isPdf: boolean; pageCount: number | null };

const TYPES: Array<{ value: DocType; label: string }> = [
  { value: "eta", label: "ETA (visa)" },
  { value: "ticket", label: "Flight ticket" },
  { value: "airbnb", label: "Airbnb booking" },
  { value: "acko", label: "Acko policy" },
  { value: "unknown", label: "Skip this" },
];
const pagesText = (p: number[]) => (p.length === 1 ? `page ${p[0]}` : `pages ${p[0]}–${p[p.length - 1]}`);

export function DropDocsSheet({ open, onClose, trip, members, items }: {
  open: boolean; onClose: () => void; trip: LocalTrip; members: LocalMember[]; items: LocalPlanItem[];
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<Picked[]>([]);
  const [rows, setRows] = useState<Row[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const [reading, setReading] = useState<string | null>(null);
  const [filing, file] = useSubmit();
  const [done, setDone] = useState<string | null>(null);
  const people = useMemo(() => members.filter((m) => !m.deleted), [members]);
  const stays = items.filter((i) => i.kind === "stay" && !i.deleted);
  const owner = people.find((m) => isRealOwner(m));
  // Dates of birth are the trip owner's to set (the server refuses anyone else).
  const canDob = useTripRole().isTripOwner;

  // Who already has a sign-in date: theirs is only replaced if you tick it (a misread date would lock them out).
  const [hasDob, setHasDob] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!open || !canDob) return;
    void fetch(`/api/share/access?trip=${trip.id}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((j: { people?: Record<string, { set?: boolean }> } | null) => {
      if (j?.people) setHasDob(new Set(Object.entries(j.people).filter(([, v]) => v.set).map(([k]) => k)));
    }).catch(() => undefined);
  }, [open, trip.id, canDob]);

  function reset() { setPicked([]); setRows([]); setProblems([]); setDone(null); }

  async function choose(list: FileList | null) {
    if (!list?.length) return;
    reset();
    const out: Picked[] = [], found: Row[] = [], errs: string[] = [];
    const context = JSON.stringify({
      people: people.map((p) => ({ id: p.id, displayName: p.displayName })),
      stays: stays.map((s) => ({ id: s.id, title: s.title, note: s.note })),
    });
    for (const f of [...list].slice(0, 12)) {
      setReading(f.name);
      const prep = await prepareFile(f);
      if (!prep.ok) { errs.push(prep.error); continue; }
      const isPdf = prep.type === "application/pdf";
      const body = new FormData();
      body.set("file", new File([prep.blob], prep.name, { type: prep.type }));
      body.set("context", context);
      try {
        const r = await fetch("/api/docs/scan", { method: "POST", body });
        const j = (await r.json().catch(() => ({}))) as { groups?: DocGroup[]; totalPages?: number; readPages?: number; error?: string };
        if (!r.ok || !j.groups) { errs.push(`${f.name}: ${j.error ?? "couldn't be read."}`); continue; }
        const idx = out.length;
        out.push({ file: new File([prep.blob], prep.name, { type: prep.type }), bytes: await prep.blob.arrayBuffer(), isPdf, pageCount: j.totalPages ?? null });
        if ((j.totalPages ?? 0) > (j.readPages ?? 0)) errs.push(`${f.name}: only the first ${j.readPages} of ${j.totalPages} pages were read.`);
        j.groups.forEach((g, n) => found.push({ ...g, key: `${idx}-${n}`, fileIdx: idx, setDob: canDob && g.type === "eta" && !!g.dob && !!g.memberId && g.memberId !== owner?.id && !hasDob.has(g.memberId) }));
      } catch {
        errs.push(`${f.name}: no signal. Try again.`);
      }
    }
    setReading(null);
    setPicked(out); setRows(found); setProblems(errs);
  }

  const update = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const targets = rows.map((r) => ({ r, t: targetFor(r, items, people) }));
  const ready = targets.filter((x) => x.t.mode !== "skip");

  async function cut(p: Picked, pages: number[]): Promise<Blob> {
    if (!p.isPdf || (p.pageCount && pages.length === p.pageCount)) return new Blob([p.bytes], { type: p.file.type });
    const { PDFDocument } = await import("pdf-lib");
    const src = await PDFDocument.load(p.bytes, { ignoreEncryption: true });
    const out = await PDFDocument.create();
    const copied = await out.copyPages(src, pages.map((n) => n - 1).filter((n) => n >= 0 && n < src.getPageCount()));
    copied.forEach((pg) => out.addPage(pg));
    return new Blob([new Uint8Array(await out.save())], { type: "application/pdf" });
  }

  const fileAll = () => file(async () => {
    let filed = 0;
    const fails: string[] = [];
    // Two groups for the same new document in one go (the same ETA twice): the second replaces the first.
    const madeNow = new Map<string, string>();
    for (const { r, t } of ready) {
      const p = picked[r.fileIdx];
      const target = t as Exclude<Target, { mode: "skip" }>;
      try {
        const blob = await cut(p, r.pages);
        const base = target.title.replace(/[·]/g, "-").replace(/\s+/g, " ").trim();
        const prepared = await prepareFile(new File([blob], `${base}${p.isPdf ? ".pdf" : ".jpg"}`, { type: blob.type }));
        if (!prepared.ok) { fails.push(prepared.error); continue; }
        const mk = `${target.title}|${target.assigneeIds.join(",")}`;
        const existing = target.mode === "replace" ? items.find((i) => i.id === target.itemId) : madeNow.has(mk) ? items.find((i) => i.id === madeNow.get(mk)) ?? null : null;
        const itemId = target.mode === "replace" ? target.itemId : madeNow.get(mk) ?? uuidv7();
        const info = await uploadPlanFile(trip.id, itemId, prepared);
        await savePlanItem({
          id: itemId, tripId: trip.id,
          kind: existing?.kind ?? "doc", title: existing?.title ?? target.title,
          assigneeIds: target.assigneeIds,
          filePath: info.filePath, fileName: info.fileName, fileType: info.fileType, fileSize: info.fileSize,
        });
        if (target.mode === "create") madeNow.set(mk, itemId);
        if (existing?.filePath && existing.filePath !== info.filePath) void forgetPlanFile(existing.filePath);
        filed++;
        if (canDob && r.setDob && r.dob && r.memberId && r.memberId !== owner?.id) {
          const res = await fetch("/api/share/access", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ trip: trip.id, member: r.memberId, action: "set", dob: r.dob }) });
          if (!res.ok) fails.push(`Sign-in date for ${people.find((x) => x.id === r.memberId)?.displayName}: ${((await res.json().catch(() => ({}))) as { error?: string }).error ?? "not set"}`);
        }
      } catch (e) {
        fails.push(`${target.title}: ${e instanceof Error ? e.message : "couldn't be filed"}`);
      }
    }
    setDone(`Filed ${filed} of ${ready.length}.${fails.length ? "" : " Friends see them after the next sync."}`);
    setProblems(fails);
    if (!fails.length) toast(`Filed ${filed} ${filed === 1 ? "document" : "documents"}`);
  });

  const who = (id: string | null) => people.find((p) => p.id === id)?.displayName ?? null;

  return (
    <Sheet open={open} onClose={() => { reset(); onClose(); }} title="Drop documents"
      footer={rows.length ? <button className="btn btn-primary w-full" disabled={filing || !ready.length || !!done} onClick={() => void fileAll()}>{filing ? "Filing…" : `File ${ready.length} ${ready.length === 1 ? "document" : "documents"}`}</button> : undefined}>
      <p className="text-[14px] text-muted">ETAs, flight e-tickets, Airbnb confirmations and the Acko policy. Several in one PDF is fine. Google reads them; nothing it reads is kept.</p>
      <input ref={fileRef} type="file" accept={ACCEPT} multiple hidden onChange={(e) => { void choose(e.target.files); e.target.value = ""; }} />
      <button className="btn btn-quiet mt-3 w-full" disabled={!!reading || filing} onClick={() => fileRef.current?.click()}><Upload size={16} /> {reading ? `Reading ${reading}…` : rows.length ? "Pick other files" : "Pick files"}</button>
      {problems.length ? <ul className="mt-3 space-y-1 rounded-xl border border-line bg-card p-3 text-[13px] text-owe" role="alert">{problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
      {done ? <p className="mt-3 rounded-xl bg-sunken p-3 text-[14px]" role="status">{done}</p> : null}
      <ul className="mt-3 space-y-3" aria-label="What was found">
        {targets.map(({ r, t }) => (
          <li key={r.key} className="rounded-xl border border-line bg-card p-3" data-doc-type={r.type}>
            <p className="flex items-center gap-2 text-[13px] text-muted"><FileText size={14} /> {picked[r.fileIdx]?.file.name} · {pagesText(r.pages)}</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <select className="field" aria-label="What it is" value={r.type} onChange={(e) => update(r.key, { type: e.target.value as DocType })}>
                {TYPES.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
              </select>
              {r.type === "eta" || r.type === "ticket" ? (
                <select className="field" aria-label="Whose" value={r.memberId ?? ""} onChange={(e) => update(r.key, { memberId: e.target.value || null, setDob: false })}>
                  <option value="">Whose?</option>
                  {people.map((p) => <option key={p.id} value={p.id}>{p.displayName}</option>)}
                </select>
              ) : r.type === "airbnb" ? (
                <select className="field" aria-label="Which stay" value={r.stayId ?? ""} onChange={(e) => update(r.key, { stayId: e.target.value || null })}>
                  <option value="">Which stay?</option>
                  {stays.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
                </select>
              ) : r.type === "acko" ? (
                <p className="self-center text-[13px] text-muted">{r.memberIds.length} insured found</p>
              ) : <span />}
            </div>
            {canDob && r.type === "eta" && r.dob && r.memberId && r.memberId !== owner?.id ? (
              <label className="mt-2 flex items-center gap-2 text-[14px]">
                <input type="checkbox" checked={r.setDob} onChange={(e) => update(r.key, { setDob: e.target.checked })} className="size-5" />
                {hasDob.has(r.memberId) ? <>Replace {who(r.memberId)?.split(/\s+/)[0]}&apos;s sign-in date with this one</> : <>Also set as {who(r.memberId)?.split(/\s+/)[0]}&apos;s sign-in date</>}
              </label>
            ) : null}
            <p className={`mt-2 text-[13px] ${t.mode === "skip" ? "text-owe" : "text-muted"}`}>
              {t.mode === "skip" ? t.why : t.mode === "replace" ? `Replaces the file on "${t.title}"` : `New: "${t.title}"`}
              {t.mode !== "skip" && t.assigneeIds.length ? ` · only ${t.assigneeIds.map((id) => who(id)?.split(/\s+/)[0] ?? "?").join(", ")}` : null}
              {r.type === "eta" && !r.memberId && r.name ? ` (name on it didn't match anyone)` : null}
            </p>
          </li>
        ))}
      </ul>
      {rows.length === 0 && !reading && picked.length > 0 ? <p className="mt-3 text-[14px] text-muted">Nothing recognised. Add these with Add a document instead.</p> : null}
    </Sheet>
  );
}
