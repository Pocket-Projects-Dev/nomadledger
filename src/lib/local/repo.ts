"use client";
import { v4 as uuidv4, v7 as uuidv7 } from "uuid";
import { getDb, getMeta, setMeta } from "./db";
import { coalesce, entityKeyOf, type OutboxRecord } from "../sync/outbox";
import { computeExpense } from "../sync/compute";
import { localFromRow } from "./rows";
import { ensureRate } from "../fx/client";
import { withFee } from "../fx/fee";
import { buildBackup, type Backup } from "./backup";
import type { SplitSpec } from "../ledger/split";
import type { LocalPlanCheck, LocalPlanItem } from "./types";
import { planCheckId } from "../plan/ids";
import { settlementForClaim, settlementIdForClaim } from "../ledger/payments";
import { matchPeople, mergePlanItems, planItemsFromFile, type PlanFile } from "../plan/import";
import type { FxMethod, LocalClaim, LocalExpense, LocalMember, LocalSettlement, LocalTopup, LocalTrip, LocalWallet } from "./types";

/* ---------- clocks ---------- */

let lastStamp = 0;
/** Strictly increasing timestamps, so queued changes keep their exact order. */
export function stamp(): string {
  let t = Date.now();
  if (t <= lastStamp) t = lastStamp + 1;
  lastStamp = t;
  return new Date(t).toISOString();
}

export function todayLocal(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const notifyWrite = () => {
  if (typeof window !== "undefined") window.dispatchEvent(new Event("nl:write"));
};

/* ---------- payloads sent to the server ---------- */

const tripData = (t: LocalTrip) => ({
  name: t.name, emoji: t.emoji, baseCurrency: t.baseCurrency, startDate: t.startDate,
  endDate: t.endDate, simplifyDebts: t.simplifyDebts, shareToken: t.shareToken, budget: t.budget ?? null,
  closedAt: t.closedAt ?? null,
});
const memberData = (m: LocalMember) => ({ tripId: m.tripId, displayName: m.displayName, upiId: m.upiId, isOwner: m.isOwner });
const expenseData = (e: LocalExpense) => ({
  tripId: e.tripId, title: e.title, category: e.category, localDate: e.localDate,
  originalAmount: e.originalAmount, originalCurrency: e.originalCurrency, fxRate: e.fxRate,
  fxRateDate: e.fxRateDate, fxMethod: e.fxMethod, fxRefRate: e.fxRefRate ?? null, walletId: e.walletId ?? null, payMethod: e.payMethod ?? null, payerMemberId: e.payerMemberId,
  split: e.split, notes: e.notes, baseAmount: e.baseAmount, shares: e.shares,
});
const walletData = (w: LocalWallet) => ({ tripId: w.tripId, name: w.name, holderMemberId: w.holderMemberId, currency: w.currency, kind: w.kind ?? "debit", last4: w.last4 ?? null, fxFeeBps: w.fxFeeBps ?? null });
const topupData = (t: LocalTopup) => ({
  tripId: t.tripId, walletId: t.walletId, memberId: t.memberId, amount: t.amount, loadedAmount: t.loadedAmount,
  localDate: t.localDate, note: t.note,
});
const planItemData = (p: LocalPlanItem) => ({
  tripId: p.tripId, kind: p.kind, parentId: p.parentId, area: p.area, title: p.title, note: p.note, url: p.url,
  startsOn: p.startsOn, endsOn: p.endsOn, scope: p.scope, assigneeIds: p.assigneeIds, position: p.position,
  // Always sent (null when empty) so the server can tell "removed" from "an older app that doesn't know".
  lat: p.lat ?? null, lng: p.lng ?? null,
  filePath: p.filePath ?? null, fileName: p.filePath ? p.fileName ?? null : null,
  fileType: p.filePath ? p.fileType ?? null : null, fileSize: p.filePath ? p.fileSize ?? null : null,
});
const planCheckData = (c: LocalPlanCheck) => ({ tripId: c.tripId, itemId: c.itemId, memberId: c.memberId, checked: c.checked });
const claimData = (c: LocalClaim) => ({ tripId: c.tripId, status: c.status, settlementId: c.settlementId });
const settlementData = (s: LocalSettlement) => ({
  tripId: s.tripId, fromMemberId: s.fromMemberId, toMemberId: s.toMemberId,
  amount: s.amount, method: s.method, note: s.note, localDate: s.localDate,
});

type Change =
  | { entity: "trip"; row: LocalTrip }
  | { entity: "member"; row: LocalMember }
  | { entity: "expense"; row: LocalExpense }
  | { entity: "settlement"; row: LocalSettlement }
  | { entity: "claim"; row: LocalClaim }
  | { entity: "wallet"; row: LocalWallet }
  | { entity: "topup"; row: LocalTopup }
  | { entity: "planitem"; row: LocalPlanItem }
  | { entity: "plancheck"; row: LocalPlanCheck };

/** Apply changes locally and queue them, all in one IndexedDB transaction. Never touches the network. */
async function commit(changes: Change[]): Promise<void> {
  const db = getDb();
  await db.transaction("rw", [db.trips, db.members, db.expenses, db.settlements, db.claims, db.wallets, db.topups, db.planItems, db.planChecks, db.outbox], async () => {
    for (const c of changes) {
      let tripId: string;
      let data: unknown;
      let deleted = false;
      if (c.entity === "trip") { await db.trips.put(c.row); tripId = c.row.id; data = tripData(c.row); }
      else if (c.entity === "member") { await db.members.put(c.row); tripId = c.row.tripId; data = memberData(c.row); }
      else if (c.entity === "expense") { await db.expenses.put(c.row); tripId = c.row.tripId; data = expenseData(c.row); }
      else if (c.entity === "claim") { await db.claims.put(c.row); tripId = c.row.tripId; data = claimData(c.row); }
      else if (c.entity === "wallet") { await db.wallets.put(c.row); tripId = c.row.tripId; data = walletData(c.row); }
      else if (c.entity === "topup") { await db.topups.put(c.row); tripId = c.row.tripId; data = topupData(c.row); }
      else if (c.entity === "planitem") { await db.planItems.put(c.row); tripId = c.row.tripId; data = planItemData(c.row); }
      else if (c.entity === "plancheck") { await db.planChecks.put(c.row); tripId = c.row.tripId; data = planCheckData(c.row); }
      else { await db.settlements.put(c.row); tripId = c.row.tripId; data = settlementData(c.row); }
      if (c.entity !== "claim" && c.entity !== "plancheck") deleted = c.row.deleted;

      const key = entityKeyOf(c.entity, c.row.id);
      const existing = await db.outbox.get(key);
      const record = coalesce(
        existing,
        { opId: uuidv7(), entity: c.entity, entityId: c.row.id, tripId, baseVersion: c.row.version, deleted, data },
        stamp(),
      );
      await db.outbox.put(record);
    }
  });
  notifyWrite();
}

/* ---------- profile ---------- */

export type Profile = { displayName: string; upiId: string | null; homeCurrency: string };

export async function getProfile(): Promise<Profile> {
  return (await getMeta<Profile>("profile")) ?? { displayName: "", upiId: null, homeCurrency: "INR" };
}

export async function saveProfile(p: Profile): Promise<void> {
  await setMeta("profile", p);
}

/* ---------- trips ---------- */

export async function createTrip(input: {
  name: string; emoji: string; baseCurrency: string; startDate: string | null; endDate: string | null; budget?: string | null;
}): Promise<string> {
  const profile = await getProfile();
  const now = stamp();
  const trip: LocalTrip = {
    id: uuidv7(), name: input.name.trim(), emoji: input.emoji, baseCurrency: input.baseCurrency,
    startDate: input.startDate, endDate: input.endDate, simplifyDebts: true, shareToken: null,
    budget: input.budget ?? null, version: 0, deleted: false, updatedAt: now,
  };
  const owner: LocalMember = {
    id: uuidv7(), tripId: trip.id, displayName: profile.displayName || "You", upiId: profile.upiId,
    isOwner: true, version: 0, deleted: false, updatedAt: stamp(),
  };
  await commit([{ entity: "trip", row: trip }, { entity: "member", row: owner }]);
  return trip.id;
}

export async function updateTrip(id: string, patch: Partial<Omit<LocalTrip, "id" | "version">>): Promise<void> {
  const t = await getDb().trips.get(id);
  if (!t) return;
  await commit([{ entity: "trip", row: { ...t, ...patch, updatedAt: stamp() } }]);
}

export async function enableShare(tripId: string): Promise<string> {
  const t = await getDb().trips.get(tripId);
  if (!t) throw new Error("Trip not found");
  if (t.shareToken) return t.shareToken;
  // Fully random (v4), unlike time-ordered ids: the link is the only thing protecting the view.
  const token = uuidv4();
  await updateTrip(tripId, { shareToken: token });
  return token;
}

export async function revokeShare(tripId: string): Promise<void> {
  await updateTrip(tripId, { shareToken: null });
}

/* ---------- members ---------- */

export async function saveMember(input: { id?: string; tripId: string; displayName: string; upiId: string | null }): Promise<string> {
  const db = getDb();
  const existing = input.id ? await db.members.get(input.id) : undefined;
  const row: LocalMember = existing
    ? { ...existing, displayName: input.displayName.trim(), upiId: input.upiId, updatedAt: stamp() }
    : { id: uuidv7(), tripId: input.tripId, displayName: input.displayName.trim(), upiId: input.upiId, isOwner: false, version: 0, deleted: false, updatedAt: stamp() };
  await commit([{ entity: "member", row }]);
  return row.id;
}

/** Add several people at once ("Asha, Bala, Chitra"), skipping names already in the trip. */
export async function addMembers(tripId: string, names: string[]): Promise<number> {
  const db = getDb();
  const existing = new Set((await db.members.where("tripId").equals(tripId).toArray()).filter((m) => !m.deleted).map((m) => m.displayName.trim().toLowerCase()));
  const rows: LocalMember[] = [];
  for (const raw of names) {
    const name = raw.trim().slice(0, 60);
    if (!name || existing.has(name.toLowerCase())) continue;
    existing.add(name.toLowerCase());
    rows.push({ id: uuidv7(), tripId, displayName: name, upiId: null, isOwner: false, version: 0, deleted: false, updatedAt: stamp() });
  }
  if (rows.length > 0) await commit(rows.map((row) => ({ entity: "member" as const, row })));
  return rows.length;
}

export async function removeMember(id: string): Promise<void> {
  const holds = await getDb().wallets.filter((w) => !w.deleted && w.holderMemberId === id).count();
  if (holds > 0) throw new Error("They hold a shared card. Remove the card first.");
  const m = await getDb().members.get(id);
  if (!m || m.isOwner) return;
  await commit([{ entity: "member", row: { ...m, deleted: true, updatedAt: stamp() } }]);
}

/* ---------- expenses ---------- */

export type ExpenseInput = {
  id?: string;
  tripId: string;
  title: string;
  category: string;
  localDate: string;
  originalAmount: string;
  originalCurrency: string;
  fxRate: string;
  fxRateDate: string | null;
  fxMethod: FxMethod;
  fxRefRate?: string | null;
  walletId?: string | null;
  payMethod?: "cash" | "card" | "upi" | "other" | null;
  payerMemberId: string;
  split: SplitSpec;
  notes: string | null;
};

export async function saveExpense(input: ExpenseInput): Promise<string> {
  const db = getDb();
  const trip = await db.trips.get(input.tripId);
  if (!trip) throw new Error("Trip not found");
  const fxRate = input.originalCurrency === trip.baseCurrency ? "1" : input.fxRate;
  const fxMethod: FxMethod = input.originalCurrency === trip.baseCurrency ? "same" : input.fxMethod;
  const computed = computeExpense({
    originalAmount: input.originalAmount, originalCurrency: input.originalCurrency, baseCurrency: trip.baseCurrency,
    fxRate, payerMemberId: input.payerMemberId, split: input.split,
  });
  const existing = input.id ? await db.expenses.get(input.id) : undefined;
  const now = stamp();
  const row: LocalExpense = {
    id: existing?.id ?? uuidv7(),
    tripId: input.tripId,
    title: input.title.trim(),
    category: input.category,
    localDate: input.localDate,
    originalAmount: input.originalAmount,
    originalCurrency: input.originalCurrency,
    fxRate,
    fxRateDate: input.originalCurrency === trip.baseCurrency ? null : input.fxRateDate,
    fxMethod,
    fxRefRate: input.originalCurrency === trip.baseCurrency ? null : input.fxRefRate ?? null,
    walletId: input.walletId ?? null,
    payMethod: input.walletId ? "card" : input.payMethod ?? null,
    baseAmount: computed.baseAmount,
    payerMemberId: input.payerMemberId,
    split: input.split,
    shares: computed.shares,
    notes: input.notes,
    version: existing?.version ?? 0,
    deleted: false,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  await commit([{ entity: "expense", row }]);
  return row.id;
}

export async function setExpenseDeleted(id: string, deleted: boolean): Promise<void> {
  const e = await getDb().expenses.get(id);
  if (!e) return;
  await commit([{ entity: "expense", row: { ...e, deleted, updatedAt: stamp() } }]);
}

export async function duplicateExpense(id: string): Promise<string | null> {
  const e = await getDb().expenses.get(id);
  if (!e) return null;
  return saveExpense({
    tripId: e.tripId, title: e.title, category: e.category, localDate: todayLocal(),
    originalAmount: e.originalAmount, originalCurrency: e.originalCurrency, fxRate: e.fxRate,
    fxRateDate: e.fxRateDate, fxMethod: e.fxMethod, fxRefRate: e.fxRefRate ?? null, walletId: e.walletId ?? null,
    payerMemberId: e.payerMemberId, split: e.split, notes: e.notes,
  });
}

/**
 * When back online: swap offline (provisional) rates for the official daily rate, and record the
 * official rate next to rates you typed or derived from a card charge, so the markup can be shown.
 * Only runs when you tap it, so balances never change underneath you.
 */
export async function refreshRates(tripId: string): Promise<{ updated: number; failed: number }> {
  const db = getDb();
  const trip = await db.trips.get(tripId);
  if (!trip) return { updated: 0, failed: 0 };
  const rows = (await db.expenses.where("tripId").equals(tripId).toArray()).filter(
    (e) => !e.deleted && e.originalCurrency !== trip.baseCurrency && (e.fxMethod === "provisional" || (e.fxMethod === "manual" && !e.fxRefRate)),
  );
  let updated = 0;
  let failed = 0;
  for (const e of rows) {
    const r = await ensureRate(e.originalCurrency, trip.baseCurrency, e.localDate);
    if (!r || r.method !== "daily") { failed++; continue; }
    const fee = e.walletId ? (await db.wallets.get(e.walletId))?.fxFeeBps ?? 0 : 0;
    if (e.fxMethod === "provisional" && fee > 0) {
      await saveExpense({
        id: e.id, tripId: e.tripId, title: e.title, category: e.category, localDate: e.localDate,
        originalAmount: e.originalAmount, originalCurrency: e.originalCurrency,
        fxRate: withFee(r.rate, fee), fxRateDate: r.rateDate, fxMethod: "manual", fxRefRate: r.rate,
        walletId: e.walletId ?? null, payMethod: e.payMethod ?? null, payerMemberId: e.payerMemberId, split: e.split, notes: e.notes,
      });
      updated++;
      continue;
    }
    const official = e.fxMethod === "provisional";
    await saveExpense({
      id: e.id, tripId: e.tripId, title: e.title, category: e.category, localDate: e.localDate,
      originalAmount: e.originalAmount, originalCurrency: e.originalCurrency,
      fxRate: official ? r.rate : e.fxRate, fxRateDate: official ? r.rateDate : e.fxRateDate,
      fxMethod: official ? "daily" : "manual", fxRefRate: official ? null : r.rate,
      walletId: e.walletId ?? null, payMethod: e.payMethod ?? null, payerMemberId: e.payerMemberId, split: e.split, notes: e.notes,
    });
    updated++;
  }
  return { updated, failed };
}

/* ---------- settlements ---------- */

export async function saveSettlement(input: {
  id?: string; tripId: string; fromMemberId: string; toMemberId: string; amount: string;
  method: LocalSettlement["method"]; note: string | null; localDate: string;
}): Promise<string> {
  const db = getDb();
  const existing = input.id ? await db.settlements.get(input.id) : undefined;
  const now = stamp();
  const row: LocalSettlement = {
    id: existing?.id ?? uuidv7(), tripId: input.tripId, fromMemberId: input.fromMemberId, toMemberId: input.toMemberId,
    amount: input.amount, method: input.method, note: input.note, localDate: input.localDate,
    version: existing?.version ?? 0, deleted: false, createdAt: existing?.createdAt ?? now, updatedAt: now,
  };
  await commit([{ entity: "settlement", row }]);
  return row.id;
}

export async function setSettlementDeleted(id: string, deleted: boolean): Promise<void> {
  const s = await getDb().settlements.get(id);
  if (!s) return;
  await commit([{ entity: "settlement", row: { ...s, deleted, updatedAt: stamp() } }]);
}

/* ---------- shared cards ---------- */

export async function saveWallet(input: {
  id?: string; tripId: string; name: string; holderMemberId: string; currency: string; kind?: "debit" | "credit" | "forex"; last4?: string | null;
  fxFeeBps?: number | null;
}): Promise<string> {
  const db = getDb();
  const existing = input.id ? await db.wallets.get(input.id) : undefined;
  const now = stamp();
  const row: LocalWallet = {
    id: existing?.id ?? uuidv7(), tripId: input.tripId, name: input.name.trim().slice(0, 60), holderMemberId: input.holderMemberId,
    currency: input.currency, kind: input.kind ?? existing?.kind ?? "debit",
    last4: input.last4 && /^\d{4}$/.test(input.last4) ? input.last4 : null,
    fxFeeBps: input.fxFeeBps === undefined ? existing?.fxFeeBps ?? null : input.fxFeeBps,
    version: existing?.version ?? 0, deleted: false, createdAt: existing?.createdAt ?? now, updatedAt: now,
  };
  await commit([{ entity: "wallet", row }]);
  return row.id;
}

/** A card can be removed only once nothing refers to it any more. */
export async function deleteWallet(id: string): Promise<boolean> {
  const db = getDb();
  const w = await db.wallets.get(id);
  if (!w) return false;
  const [tops, spends] = await Promise.all([
    db.topups.where("walletId").equals(id).filter((t) => !t.deleted).count(),
    db.expenses.where("tripId").equals(w.tripId).filter((e) => !e.deleted && e.walletId === id).count(),
  ]);
  if (tops > 0 || spends > 0) return false;
  await commit([{ entity: "wallet", row: { ...w, deleted: true, updatedAt: stamp() } }]);
  return true;
}

export async function saveTopup(input: {
  id?: string; tripId: string; walletId: string; memberId: string; amount: string; loadedAmount: string | null; localDate: string; note: string | null;
}): Promise<string> {
  const db = getDb();
  const existing = input.id ? await db.topups.get(input.id) : undefined;
  const now = stamp();
  const row: LocalTopup = {
    id: existing?.id ?? uuidv7(), tripId: input.tripId, walletId: input.walletId, memberId: input.memberId, amount: input.amount,
    loadedAmount: input.loadedAmount, localDate: input.localDate, note: input.note?.trim() ? input.note.trim().slice(0, 200) : null,
    version: existing?.version ?? 0, deleted: false, createdAt: existing?.createdAt ?? now, updatedAt: now,
  };
  await commit([{ entity: "topup", row }]);
  return row.id;
}

export async function setTopupDeleted(id: string, deleted: boolean): Promise<void> {
  const t = await getDb().topups.get(id);
  if (!t) return;
  await commit([{ entity: "topup", row: { ...t, deleted, updatedAt: stamp() } }]);
}

/* ---------- trip plan ---------- */

export type PlanItemInput = Partial<Omit<LocalPlanItem, "id" | "tripId" | "version" | "deleted" | "createdAt" | "updatedAt">> & {
  id?: string; tripId: string; kind: LocalPlanItem["kind"]; title: string;
};

export async function savePlanItem(input: PlanItemInput): Promise<string> {
  const db = getDb();
  const existing = input.id ? await db.planItems.get(input.id) : undefined;
  const now = stamp();
  const last = existing ? null : await db.planItems.where("tripId").equals(input.tripId).toArray();
  const clean = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);
  const row: LocalPlanItem = {
    // A new item can bring its own id (a file is uploaded under it before the item is saved).
    id: existing?.id ?? input.id ?? uuidv7(),
    tripId: input.tripId,
    kind: input.kind,
    parentId: input.parentId === undefined ? existing?.parentId ?? null : input.parentId,
    area: clean(input.area === undefined ? existing?.area : input.area)?.slice(0, 60) ?? null,
    title: input.title.trim().slice(0, 120),
    note: clean(input.note === undefined ? existing?.note : input.note)?.slice(0, 2000) ?? null,
    url: (() => { const u = clean(input.url === undefined ? existing?.url : input.url); return u && /^https?:\/\//.test(u) ? u.slice(0, 1000) : null; })(),
    startsOn: input.startsOn === undefined ? existing?.startsOn ?? null : input.startsOn,
    endsOn: input.endsOn === undefined ? existing?.endsOn ?? null : input.endsOn,
    scope: input.scope === undefined ? existing?.scope ?? (input.kind === "pack" ? "each" : null) : input.scope,
    assigneeIds: input.assigneeIds ?? existing?.assigneeIds ?? [],
    position: input.position ?? existing?.position ?? (last ? last.reduce((m, x) => Math.max(m, x.position + 1), 0) : 0),
    lat: input.lat === undefined ? existing?.lat ?? null : input.lat,
    lng: input.lng === undefined ? existing?.lng ?? null : input.lng,
    filePath: input.filePath === undefined ? existing?.filePath ?? null : input.filePath,
    fileName: input.filePath === undefined ? existing?.fileName ?? null : input.fileName ?? null,
    fileType: input.filePath === undefined ? existing?.fileType ?? null : input.fileType ?? null,
    fileSize: input.filePath === undefined ? existing?.fileSize ?? null : input.fileSize ?? null,
    addedBy: existing?.addedBy ?? null,
    version: existing?.version ?? 0,
    deleted: false,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  await commit([{ entity: "planitem", row }]);
  return row.id;
}

/**
 * Removes an item; places, stays and ideas under a stop go with it.
 * Returns exactly what was removed, so Undo brings back those and nothing removed earlier.
 */
export async function setPlanItemDeleted(id: string, deleted: boolean): Promise<string[]> {
  const db = getDb();
  const item = await db.planItems.get(id);
  if (!item) return [];
  const children = item.kind === "base" ? await db.planItems.where("tripId").equals(item.tripId).filter((x) => x.parentId === id && x.deleted !== deleted).toArray() : [];
  const rows = [item, ...children];
  await commit(rows.map((row) => ({ entity: "planitem" as const, row: { ...row, deleted, updatedAt: stamp() } })));
  return rows.map((r) => r.id);
}

/** Undo for a removal: brings back exactly these items. */
export async function restorePlanItems(ids: string[]): Promise<void> {
  const rows = (await getDb().planItems.bulkGet(ids)).filter((r): r is LocalPlanItem => !!r && r.deleted);
  if (rows.length) await commit(rows.map((row) => ({ entity: "planitem" as const, row: { ...row, deleted: false, updatedAt: stamp() } })));
}

export async function setPlanCheck(tripId: string, itemId: string, memberId: string, checked: boolean): Promise<void> {
  const db = getDb();
  const id = planCheckId(itemId, memberId);
  const existing = await db.planChecks.get(id);
  await commit([{ entity: "plancheck", row: { id, tripId, itemId, memberId, checked, version: existing?.version ?? 0, updatedAt: stamp() } }]);
}

/** Group items (places, ideas): done when anyone ticks it; unticking clears it for everyone. */
export async function setPlanItemDone(tripId: string, itemId: string, done: boolean, byMemberId: string): Promise<void> {
  const db = getDb();
  const checks = await db.planChecks.where("itemId").equals(itemId).toArray();
  const rows: LocalPlanCheck[] = done
    ? [{ id: planCheckId(itemId, byMemberId), tripId, itemId, memberId: byMemberId, checked: true, version: checks.find((c) => c.memberId === byMemberId)?.version ?? 0, updatedAt: stamp() }]
    : checks.filter((c) => c.checked).map((c) => ({ ...c, checked: false, updatedAt: stamp() }));
  if (rows.length) await commit(rows.map((row) => ({ entity: "plancheck" as const, row })));
}

/** Adds a whole plan file to a trip: people who aren't in it yet (if asked), then every item. */
export async function importPlan(tripId: string, plan: PlanFile, addPeople: boolean, replaceItinerary = false): Promise<{ added: number; updated: number; people: number; removed: number }> {
  const db = getDb();
  let members = await db.members.where("tripId").equals(tripId).toArray();
  let match = matchPeople(plan, members);
  let people = 0;
  if (addPeople && match.missing.length) {
    people = await addMembers(tripId, match.missing);
    members = await db.members.where("tripId").equals(tripId).toArray();
    match = matchPeople(plan, members);
  }
  const existing = await db.planItems.where("tripId").equals(tripId).toArray();
  const start = existing.reduce((m, x) => Math.max(m, x.position + 1), 0);
  const fileItems = planItemsFromFile(plan, () => uuidv7(), (n) => match.byName.get(n.trim().toLowerCase()));
  const { create, update, stale } = mergePlanItems(fileItems, existing);
  const removed = replaceItinerary ? stale : [];
  const byId = new Map(existing.map((x) => [x.id, x]));
  const now = stamp();
  await commit([
    ...create.map((it) => ({ entity: "planitem" as const, row: { ...it, tripId, position: start + it.position, addedBy: null, version: 0, deleted: false, createdAt: now, updatedAt: now } })),
    ...update.map(({ id, patch }) => ({ entity: "planitem" as const, row: { ...byId.get(id)!, ...patch, updatedAt: now } })),
    ...removed.map((id) => ({ entity: "planitem" as const, row: { ...byId.get(id)!, deleted: true, updatedAt: now } })),
  ]);
  return { added: create.length, updated: update.length, people, removed: removed.length };
}

/* ---------- friends' "I've paid" claims ---------- */

/**
 * Confirm a friend's claim: records the payment and marks the claim accepted, in one go.
 * The check and the writes share one transaction, and the payment's id comes from the claim's, so
 * a double tap or a second phone can't record the same money twice (v19).
 */
export async function acceptClaim(claimId: string): Promise<string | null> {
  const db = getDb();
  return db.transaction("rw", [db.trips, db.members, db.expenses, db.settlements, db.claims, db.wallets, db.topups, db.planItems, db.planChecks, db.outbox], async () => {
    const c = await db.claims.get(claimId);
    if (!c || c.status !== "pending") return null;
    const existing = await db.settlements.get(settlementIdForClaim(c.id));
    const settlement = settlementForClaim(c, existing, stamp(), todayLocal());
    await commit([
      { entity: "settlement", row: settlement },
      { entity: "claim", row: { ...c, status: "accepted", settlementId: settlement.id, updatedAt: stamp() } },
    ]);
    return settlement.id;
  });
}

export async function declineClaim(claimId: string): Promise<void> {
  const db = getDb();
  const c = await db.claims.get(claimId);
  if (!c || c.status !== "pending") return;
  await commit([{ entity: "claim", row: { ...c, status: "declined", settlementId: null, updatedAt: stamp() } }]);
}

/** Undo a decision (from the toast): the payment it created is removed and the claim is pending again. */
export async function reopenClaim(claimId: string): Promise<void> {
  const db = getDb();
  const c = await db.claims.get(claimId);
  if (!c) return;
  const s = c.settlementId ? await db.settlements.get(c.settlementId) : undefined;
  const changes: Change[] = [{ entity: "claim", row: { ...c, status: "pending", settlementId: null, updatedAt: stamp() } }];
  if (s) changes.unshift({ entity: "settlement", row: { ...s, deleted: true, updatedAt: stamp() } });
  await commit(changes);
}

/* ---------- your own backup ---------- */

export async function exportBackup(): Promise<Backup> {
  const db = getDb();
  const [trips, members, expenses, settlements, wallets, topups, planItems, planChecks, profile, session] = await Promise.all([
    db.trips.toArray(), db.members.toArray(), db.expenses.toArray(), db.settlements.toArray(), db.wallets.toArray(), db.topups.toArray(),
    db.planItems.toArray(), db.planChecks.toArray(),
    getMeta<Profile>("profile"), getMeta<{ email: string }>("session"),
  ]);
  const backup = buildBackup({ exportedAt: new Date().toISOString(), account: session?.email ?? null, profile: profile ?? null, trips, members, expenses, settlements, wallets, topups, planItems, planChecks });
  await setMeta("lastBackupAt", backup.exportedAt);
  return backup;
}

/**
 * Puts everything from a backup back on this phone and sends it to the server again.
 * The server reconciles: missing items are recreated, unchanged ones are saved as-is, and
 * anything changed since the backup comes back for review rather than being overwritten.
 */
export async function restoreBackup(b: Backup): Promise<number> {
  const changes: Change[] = [
    ...b.trips.map((row) => ({ entity: "trip" as const, row: { ...row, updatedAt: stamp() } })),
    ...b.members.map((row) => ({ entity: "member" as const, row: { ...row, updatedAt: stamp() } })),
    // Cards before the expenses that were paid with them.
    ...(b.wallets ?? []).map((row) => ({ entity: "wallet" as const, row: { ...row, updatedAt: stamp() } })),
    ...(b.topups ?? []).map((row) => ({ entity: "topup" as const, row: { ...row, updatedAt: stamp() } })),
    ...b.expenses.map((row) => ({ entity: "expense" as const, row: { ...row, updatedAt: stamp() } })),
    ...b.settlements.map((row) => ({ entity: "settlement" as const, row: { ...row, updatedAt: stamp() } })),
    // Stops before the places under them, items before their ticks.
    ...[...(b.planItems ?? [])].sort((x, y) => (x.kind === "base" ? 0 : 1) - (y.kind === "base" ? 0 : 1))
      .map((row) => ({ entity: "planitem" as const, row: { ...row, updatedAt: stamp() } })),
    ...(b.planChecks ?? []).map((row) => ({ entity: "plancheck" as const, row: { ...row, updatedAt: stamp() } })),
  ];
  await commit(changes);
  if (b.profile && !(await getMeta<Profile>("profile"))?.upiId) await saveProfile(b.profile);
  return changes.length;
}

/* ---------- review queue ---------- */

/** Keep the version on this device: requeue it on top of the server's version. */
export async function resolveKeepMine(entityKey: string): Promise<void> {
  const db = getDb();
  await db.transaction("rw", [db.outbox, db.conflicts], async () => {
    const c = await db.conflicts.get(entityKey);
    const rec = await db.outbox.get(entityKey);
    if (c && rec) await db.outbox.put({ ...rec, baseVersion: c.serverVersion, status: "pending", lastError: null, opId: uuidv7() });
    await db.conflicts.delete(entityKey);
  });
  notifyWrite();
}

/** Throw away this device's change and take the server's version. */
export async function resolveUseServer(entityKey: string): Promise<void> {
  const db = getDb();
  await db.transaction("rw", [db.outbox, db.conflicts, db.trips, db.members, db.expenses, db.settlements, db.claims, db.wallets, db.topups, db.planItems, db.planChecks], async () => {
    const c = await db.conflicts.get(entityKey);
    if (c) await putServerRow(c.entity, c.serverRow);
    await db.outbox.delete(entityKey);
    await db.conflicts.delete(entityKey);
  });
}

export async function retryAllRejected(): Promise<number> {
  const db = getDb();
  const rows = await db.outbox.where("status").equals("rejected").toArray();
  await db.outbox.bulkPut(rows.map((r) => ({ ...r, status: "pending" as const, lastError: null, opId: uuidv7() })));
  notifyWrite();
  return rows.length;
}

export async function retryRejected(entityKey: string): Promise<void> {
  const db = getDb();
  const rec = await db.outbox.get(entityKey);
  if (rec) await db.outbox.put({ ...rec, status: "pending", lastError: null, opId: uuidv7() });
  notifyWrite();
}

/** Drop a change the server refused. Unsynced records are removed; synced ones are re-downloaded. */
export async function discardRejected(entityKey: string): Promise<void> {
  const db = getDb();
  const rec: OutboxRecord | undefined = await db.outbox.get(entityKey);
  if (!rec) return;
  await db.outbox.delete(entityKey);
  if (rec.baseVersion === 0) {
    if (rec.entity === "trip") await db.trips.delete(rec.entityId);
    else if (rec.entity === "member") await db.members.delete(rec.entityId);
    else if (rec.entity === "expense") await db.expenses.delete(rec.entityId);
    else if (rec.entity === "claim") await setMeta("cursor", 0);
    else if (rec.entity === "wallet") await db.wallets.delete(rec.entityId);
    else if (rec.entity === "topup") await db.topups.delete(rec.entityId);
    else if (rec.entity === "planitem") await db.planItems.delete(rec.entityId);
    else if (rec.entity === "plancheck") await db.planChecks.delete(rec.entityId);
    else await db.settlements.delete(rec.entityId);
  } else {
    await setMeta("cursor", 0); // full re-download restores the server copy
  }
  notifyWrite();
}

export async function putServerRow(entity: string, row: Record<string, unknown>): Promise<void> {
  const db = getDb();
  const local = localFromRow(entity, row);
  if (entity === "trip") await db.trips.put(local as LocalTrip);
  else if (entity === "member") await db.members.put(local as LocalMember);
  else if (entity === "expense") await db.expenses.put(local as LocalExpense);
  else if (entity === "claim") await db.claims.put(local as LocalClaim);
  else if (entity === "wallet") await db.wallets.put(local as LocalWallet);
  else if (entity === "topup") await db.topups.put(local as LocalTopup);
  else if (entity === "planitem") await db.planItems.put(local as LocalPlanItem);
  else if (entity === "plancheck") await db.planChecks.put(local as LocalPlanCheck);
  else await db.settlements.put(local as LocalSettlement);
}
