import { z } from "zod";
import type { LocalPlanItem, PackScope } from "../local/types.ts";
import { parsePin } from "./pins.ts";
export { whoTicks } from "./format.ts";

/**
 * A trip plan file: itinerary stops with places and stays, a packing list and documents.
 * Plain JSON so it can be written by hand or generated, and checked before anything is saved.
 */
const name = z.string().trim().min(1).max(60);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const web = z.string().max(1000).regex(/^https?:\/\//);
export const PlanFileSchema = z.object({
  app: z.literal("nomadledger-plan"),
  format: z.literal(1),
  title: z.string().max(80).optional(),
  country: z.string().max(60).optional(),
  you: name.optional(),
  people: z.array(name).max(50).default([]),
  itinerary: z.array(z.object({
    base: z.string().trim().min(1).max(120),
    checkIn: day.optional(),
    checkOut: day.optional(),
    note: z.string().max(2000).optional(),
    /** pin: a Google Maps link in any form, "lat, lng", or degrees-minutes-seconds. */
    stay: z.object({ name: z.string().trim().min(1).max(120), address: z.string().max(500).optional(), url: web.optional(), note: z.string().max(2000).optional(), pin: z.string().max(1000).optional() }).optional(),
    areas: z.array(z.object({ area: z.string().trim().min(1).max(60), places: z.array(z.string().trim().min(1).max(120)).max(100) })).max(30).default([]),
  })).max(60).default([]),
  ideas: z.array(z.string().trim().min(1).max(120)).max(100).default([]),
  checklist: z.array(z.object({
    item: z.string().trim().min(1).max(120),
    type: z.enum(["everyone", "shared", "assigned", "optional", "reminder"]),
    for: z.array(name).max(50).optional(),
    note: z.string().max(500).optional(),
  })).max(300).default([]),
  /** only: names of the people who may see it on their own link (default: everyone on the trip). */
  documents: z.array(z.object({ title: z.string().trim().min(1).max(120), note: z.string().max(2000).optional(), url: web.optional(), only: z.array(name).max(50).optional() })).max(50).default([]),
});
export type PlanFile = z.infer<typeof PlanFileSchema>;

export function parsePlanFile(text: string): { ok: true; plan: PlanFile } | { ok: false; error: string } {
  let json: unknown;
  try { json = JSON.parse(text); } catch { return { ok: false, error: "That file isn't a plan file (it isn't valid JSON)." }; }
  if ((json as { app?: unknown })?.app !== "nomadledger-plan") return { ok: false, error: "That file isn't a NomadLedger plan file." };
  const r = PlanFileSchema.safeParse(json);
  if (!r.success) {
    const where = r.error.issues[0]?.path.join(" › ") || "the file";
    return { ok: false, error: `The plan file has a problem in ${where}. Nothing was changed.` };
  }
  return { ok: true, plan: r.data };
}

const norm = (s: string) => s.trim().toLowerCase();

/** Which people in the file are already in the trip (by first name), and which are new. */
export function matchPeople(plan: PlanFile, members: Array<{ id: string; displayName: string; isOwner: boolean; deleted?: boolean }>) {
  const live = members.filter((m) => !m.deleted);
  const owner = live.find((m) => m.isOwner);
  const byName = new Map<string, string>();
  const missing: string[] = [];
  const names = [...new Set([...plan.people, ...plan.checklist.flatMap((c) => c.for ?? []), ...plan.documents.flatMap((d) => d.only ?? []), ...(plan.you ? [plan.you] : [])])];
  for (const n of names) {
    const key = norm(n);
    if (owner && plan.you && norm(plan.you) === key) { byName.set(key, owner.id); continue; }
    const hit = live.find((m) => norm(m.displayName) === key || norm(m.displayName).split(/\s+/)[0] === key.split(/\s+/)[0]);
    if (hit) byName.set(key, hit.id);
    else missing.push(n.trim());
  }
  return { byName, missing };
}

type NewItem = Omit<LocalPlanItem, "id" | "tripId" | "version" | "deleted" | "createdAt" | "updatedAt" | "addedBy">;

/**
 * Turns a plan file into plan items, in display order. `idOf` gives each new item an id (so the
 * caller controls id generation) and `memberOf` maps a person's name to a member id.
 */
export function planItemsFromFile(plan: PlanFile, idOf: () => string, memberOf: (name: string) => string | undefined): Array<NewItem & { id: string }> {
  const out: Array<NewItem & { id: string }> = [];
  let pos = 0;
  const blank = { parentId: null, area: null, note: null, url: null, startsOn: null, endsOn: null, scope: null as PackScope | null, assigneeIds: [] as string[], lat: null as number | null, lng: null as number | null };
  for (const b of plan.itinerary) {
    const baseId = idOf();
    out.push({ ...blank, id: baseId, kind: "base", title: b.base, note: b.note ?? null, startsOn: b.checkIn ?? null, endsOn: b.checkOut ?? null, position: pos++ });
    if (b.stay) {
      const pin = parsePin(b.stay.pin);
      out.push({ ...blank, id: idOf(), kind: "stay", parentId: baseId, title: b.stay.name, note: [b.stay.address, b.stay.note].filter(Boolean).join("\n") || null, url: b.stay.url ?? null, startsOn: b.checkIn ?? null, endsOn: b.checkOut ?? null, lat: pin?.lat ?? null, lng: pin?.lng ?? null, position: pos++ });
    }
    for (const a of b.areas) for (const p of a.places) out.push({ ...blank, id: idOf(), kind: "place", parentId: baseId, area: a.area, title: p, position: pos++ });
  }
  for (const i of plan.ideas) out.push({ ...blank, id: idOf(), kind: "idea", title: i, position: pos++ });
  for (const c of plan.checklist) {
    if (c.type === "reminder") { out.push({ ...blank, id: idOf(), kind: "note", title: c.item, note: c.note ?? null, position: pos++ }); continue; }
    const scope: PackScope = c.type === "everyone" ? "each" : c.type === "shared" ? "shared" : "some";
    const assigneeIds = c.type === "assigned" ? (c.for ?? []).map((n) => memberOf(n)).filter((x): x is string => !!x) : [];
    out.push({ ...blank, id: idOf(), kind: "pack", title: c.item, note: c.note ?? null, scope, assigneeIds, position: pos++ });
  }
  for (const d of plan.documents) {
    const only = (d.only ?? []).map((n) => memberOf(n)).filter((x): x is string => !!x);
    out.push({ ...blank, id: idOf(), kind: "doc", title: d.title, note: d.note ?? null, url: d.url ?? null, assigneeIds: only, position: pos++ });
  }
  return out;
}

type FileItem = ReturnType<typeof planItemsFromFile>[number];
type Existing = Pick<LocalPlanItem, "id" | "kind" | "title" | "parentId" | "deleted"> & Partial<LocalPlanItem>;

/**
 * Importing into a trip that already has a plan: items already there (same kind, same name, under
 * the same stop) are updated with what the file adds (pins, notes, dates); the rest is added.
 * Nothing is removed, a blank in the file never wipes something you typed in the app, and
 * something you removed on purpose isn't brought back.
 */
export function mergePlanItems(fileItems: FileItem[], existing: Existing[]) {
  const baseTitle = new Map(existing.filter((x) => x.kind === "base").map((x) => [x.id, norm(x.title)]));
  const keyOf = (kind: string, title: string, parentTitle: string | null) => `${kind}|${parentTitle ?? ""}|${norm(title)}`;
  const have = new Map<string, Existing>();
  // Live items win over removed ones with the same name.
  for (const x of [...existing].sort((a, b) => Number(a.deleted) - Number(b.deleted))) {
    const k = keyOf(x.kind, x.title, x.parentId ? baseTitle.get(x.parentId) ?? x.parentId : null);
    if (!have.has(k)) have.set(k, x);
  }
  const fileBaseTitle = new Map(fileItems.filter((x) => x.kind === "base").map((x) => [x.id, norm(x.title)]));
  const idFor = new Map<string, string>(); // file id → id it ends up with
  const create: FileItem[] = [];
  const update: Array<{ id: string; patch: Partial<LocalPlanItem> }> = [];
  const matched = new Set<string>(); // existing items the file names
  for (const f of fileItems) {
    const parentId = f.parentId ? idFor.get(f.parentId) ?? f.parentId : null;
    const hit = have.get(keyOf(f.kind, f.title, f.parentId ? fileBaseTitle.get(f.parentId) ?? null : null));
    if (!hit) { idFor.set(f.id, f.id); create.push({ ...f, parentId }); continue; }
    idFor.set(f.id, hit.id);
    matched.add(hit.id);
    if (hit.deleted) continue; // removed on purpose: leave it removed
    const patch: Partial<LocalPlanItem> = {};
    const fields = ["note", "url", "area", "startsOn", "endsOn", "lat", "lng"] as const;
    for (const k of fields) {
      const v = f[k];
      if (v != null && v !== (hit[k] ?? null)) (patch as Record<string, unknown>)[k] = v;
    }
    if (f.assigneeIds.length && JSON.stringify(f.assigneeIds) !== JSON.stringify(hit.assigneeIds ?? [])) patch.assigneeIds = f.assigneeIds;
    if (Object.keys(patch).length) update.push({ id: hit.id, patch });
  }
  // v18 "replace the itinerary": stops, stays and places the file doesn't name. Packing, documents,
  // ideas and notes are never removed this way.
  const stale = existing.filter((x) => !x.deleted && (x.kind === "base" || x.kind === "stay" || x.kind === "place") && !matched.has(x.id)).map((x) => x.id);
  return { create, update, stale };
}

