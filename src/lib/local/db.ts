"use client";
import Dexie, { type Table } from "dexie";
import type { OutboxRecord } from "../sync/outbox";
import type {
  FxCacheRow,
  LocalClaim,
  LocalConflict,
  LocalPlanCheck,
  LocalPlanItem,
  LocalTopup,
  LocalWallet,
  LocalExpense,
  LocalHistory,
  LocalMember,
  LocalSettlement,
  LocalTrip,
  MetaRow,
} from "./types";

export class NomadDB extends Dexie {
  trips!: Table<LocalTrip, string>;
  members!: Table<LocalMember, string>;
  expenses!: Table<LocalExpense, string>;
  settlements!: Table<LocalSettlement, string>;
  claims!: Table<LocalClaim, string>;
  wallets!: Table<LocalWallet, string>;
  topups!: Table<LocalTopup, string>;
  planItems!: Table<LocalPlanItem, string>;
  planChecks!: Table<LocalPlanCheck, string>;
  history!: Table<LocalHistory, number>;
  outbox!: Table<OutboxRecord, string>;
  conflicts!: Table<LocalConflict, string>;
  fx!: Table<FxCacheRow, string>;
  meta!: Table<MetaRow, string>;

  constructor() {
    super("nomadledger");
    this.version(1).stores({
      trips: "id, updatedAt",
      members: "id, tripId",
      expenses: "id, tripId, localDate",
      settlements: "id, tripId",
      history: "id, entityId, tripId",
      outbox: "entityKey, opId, createdAt, status, tripId",
      conflicts: "entityKey, tripId",
      fx: "key, pair, date",
      meta: "key",
    });
    // v2: friends' "I've paid" claims. Existing data is kept; Dexie only adds the new table.
    this.version(2).stores({ claims: "id, tripId, status" });
    // v3: shared cards and their top-ups.
    this.version(3).stores({ wallets: "id, tripId", topups: "id, tripId, walletId" });
    // v4: the trip plan (itinerary, stays, packing list, documents) and its ticks.
    this.version(4).stores({ planItems: "id, tripId, kind", planChecks: "id, tripId, itemId" });
  }
}

let instance: NomadDB | null = null;

/** Browser-only. The app shell never renders on the server, so this is never called there. */
export function getDb(): NomadDB {
  if (!instance) instance = new NomadDB();
  return instance;
}

export async function getMeta<T>(key: string): Promise<T | undefined> {
  const row = await getDb().meta.get(key);
  return row?.value as T | undefined;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await getDb().meta.put({ key, value });
}

/** Wipe everything on this device (used when a different account signs in). */
export async function clearLocalData(): Promise<void> {
  const db = getDb();
  await db.transaction("rw", [db.trips, db.members, db.expenses, db.settlements, db.claims, db.wallets, db.topups, db.planItems, db.planChecks, db.history, db.outbox, db.conflicts, db.meta], async () => {
    await Promise.all([
      db.trips.clear(), db.members.clear(), db.expenses.clear(), db.settlements.clear(), db.claims.clear(), db.wallets.clear(), db.topups.clear(), db.planItems.clear(), db.planChecks.clear(),
      db.history.clear(), db.outbox.clear(), db.conflicts.clear(), db.meta.clear(),
    ]);
  });
  // Saved copies of plan documents belong to the account that opened them.
  try { if (typeof caches !== "undefined") await caches.delete("nl-guest"); } catch { /* not available */ }
}
