"use client";
import { getDb, getMeta, setMeta } from "../local/db";
import { putServerRow } from "../local/repo";
import { historyFromRow, localFromRow } from "../local/rows";
import type { LocalPlanCheck, LocalPlanItem } from "../local/types";
import type { LocalClaim, LocalExpense, LocalMember, LocalSettlement, LocalTopup, LocalTrip, LocalWallet } from "../local/types";
import { getBrowserSupabase } from "../supabase/client";
import { afterApplied, backoffDelay, isTransientError } from "./outbox";
import type { PullResponse, PushResponse } from "./schema";
import { encodeCursors, seedTripCursors, type CursorMap } from "./cursors";
import { lostTrips, organiserFromRow } from "../organisers";
import { REQUIRED_MIGRATION_FILE, REQUIRED_SCHEMA_VERSION } from "./version";

export type SyncStatus = "idle" | "syncing" | "offline" | "error" | "signed_out";
export type EngineState = {
  status: SyncStatus;
  lastSyncedAt: string | null;
  lastError: string | null;
  /** Changes held back for now (waiting on something else to sync); retried automatically. */
  waiting: number;
  /** A setup problem worth showing even when sync works (e.g. a migration not run). */
  notice: string | null;
};

class AuthError extends Error {}
class HaltError extends Error {}

const BATCH = 50;

class SyncEngine {
  private state: EngineState = { status: "idle", lastSyncedAt: null, lastError: null, waiting: 0, notice: null };
  private listeners = new Set<() => void>();
  private started = false;
  private running = false;
  private again = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private interval: ReturnType<typeof setInterval> | null = null;
  private attempt = 0;
  private waitAttempt = 0;
  private checkedSchema = false;
  /** null = not asked yet; false = the database has no migration 015 (pull the v14 way). */
  private perTrip: boolean | null = null;
  private perTripCheckedAt = 0;
  private cleanup: Array<() => void> = [];

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getState = () => this.state;

  private set(patch: Partial<EngineState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((l) => l());
  }

  async start() {
    if (this.started || typeof window === "undefined") return;
    this.started = true;
    const last = await getMeta<string>("lastSyncedAt");
    const lost = await getMeta<{ text: string; at: number }>("lostNotice");
    this.set({ lastSyncedAt: last ?? null, status: navigator.onLine ? "idle" : "offline", ...(lost && Date.now() - lost.at < 86_400_000 ? { notice: lost.text } : {}) });
    await this.requeueTransientRejections();

    const on = (target: EventTarget, ev: string, fn: () => void) => {
      target.addEventListener(ev, fn);
      this.cleanup.push(() => target.removeEventListener(ev, fn));
    };
    on(window, "online", () => { this.attempt = 0; this.waitAttempt = 0; this.requestSync(0); });
    on(window, "offline", () => this.set({ status: "offline" }));
    on(document, "visibilitychange", () => { if (document.visibilityState === "visible") this.requestSync(0); });
    on(window, "nl:write", () => this.requestSync(2000));
    this.interval = setInterval(() => {
      if (document.visibilityState === "visible" && navigator.onLine) this.requestSync(0);
    }, 30_000);

    // Live updates only tell us to pull; their payloads are never trusted.
    try {
      const supabase = getBrowserSupabase();
      const channel = supabase.channel("nl-changes");
      for (const table of ["trips", "members", "expenses", "settlements", "payment_claims", "wallets", "topups", "plan_items", "plan_checks"]) {
        channel.on("postgres_changes", { event: "*", schema: "public", table }, () => this.requestSync(800));
      }
      channel.subscribe();
      this.cleanup.push(() => { supabase.removeChannel(channel); });
    } catch {
      /* realtime is optional */
    }
    this.requestSync(0);
  }

  stop() {
    this.cleanup.forEach((c) => c());
    this.cleanup = [];
    if (this.interval) clearInterval(this.interval);
    if (this.timer) clearTimeout(this.timer);
    this.started = false;
  }

  requestSync(delay = 0) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.run(), delay);
  }

  async run() {
    if (this.running) { this.again = true; return; }
    if (!navigator.onLine) { this.set({ status: "offline" }); return; }
    this.running = true;
    this.set({ status: "syncing", lastError: null });
    try {
      const waiting = await this.push();
      await this.pull();
      const now = new Date().toISOString();
      await setMeta("lastSyncedAt", now);
      this.attempt = 0;
      this.set({ status: "idle", lastSyncedAt: now, waiting });
      if (waiting > 0) this.requestSync(backoffDelay(this.waitAttempt++));
      else this.waitAttempt = 0;
      void this.checkSchema();
    } catch (e) {
      if (e instanceof AuthError) {
        this.set({ status: "signed_out", lastError: "Sign in again to sync. Your changes are safe on this device." });
      } else {
        const offline = !navigator.onLine || e instanceof TypeError;
        this.set({ status: offline ? "offline" : "error", lastError: e instanceof Error ? e.message : "Sync failed" });
        const delay = backoffDelay(this.attempt++);
        this.requestSync(delay);
      }
    } finally {
      this.running = false;
      if (this.again) { this.again = false; this.requestSync(0); }
    }
  }

  /** Older versions marked temporary server problems as permanent refusals. Give those another go. */
  private async requeueTransientRejections() {
    const db = getDb();
    const stuck = await db.outbox.where("status").equals("rejected").toArray();
    const transient = stuck.filter((r) => isTransientError(r.lastError));
    if (transient.length === 0) return;
    await db.outbox.bulkPut(transient.map((r) => ({ ...r, status: "pending" as const, lastError: null })));
  }

  /** Once per app start: warn if the database is behind this version of the app. */
  private async checkSchema() {
    if (this.checkedSchema) return;
    try {
      const res = await fetch("/api/health", { cache: "no-store", credentials: "same-origin" });
      if (!res.ok) return;
      this.checkedSchema = true;
      const body = (await res.json()) as { schemaVersion: number | null };
      const v = body.schemaVersion ?? 3;
      // Only ever adds a warning, so it can't wipe one the pull just set (e.g. "no longer an organiser").
      if (v < REQUIRED_SCHEMA_VERSION) {
        this.set({ notice: `Your database is on version ${v}; this app needs ${REQUIRED_SCHEMA_VERSION}. Run ${REQUIRED_MIGRATION_FILE} in the Supabase SQL Editor. Features from the newest update won't work until then.` });
      }
    } catch {
      /* try again next start */
    }
  }

  /** Sends queued changes. Returns how many are being held back to retry later. */
  private async push(): Promise<number> {
    const db = getDb();
    const heldBack = new Set<string>(); // retried this run: don't resend them in a loop
    for (let round = 0; round < 40; round++) {
      const all = await db.outbox.where("status").equals("pending").sortBy("createdAt");
      const batch = all.filter((r) => !heldBack.has(r.entityKey)).slice(0, BATCH);
      if (batch.length === 0) break;

      const ops = batch.map((r) => ({
        opId: r.opId, entity: r.entity, entityId: r.entityId, baseVersion: r.baseVersion,
        deleted: r.deleted, data: r.data, clientTs: r.updatedAt,
      }));
      const res = await fetch("/api/sync/push", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ops }),
        cache: "no-store",
        credentials: "same-origin",
      });
      if (res.status === 401) throw new AuthError();
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new HaltError(body.error ?? `Server error ${res.status}`);
      }

      const { results, halted } = (await res.json()) as PushResponse;
      const byOp = new Map(results.map((r) => [r.opId, r]));

      await db.transaction("rw", [db.outbox, db.conflicts, db.trips, db.members, db.expenses, db.settlements, db.claims, db.wallets, db.topups, db.planItems, db.planChecks], async () => {
        for (const sent of batch) {
          const r = byOp.get(sent.opId);
          if (!r) continue; // not reached (batch halted): stays pending, untouched
          const current = await db.outbox.get(sent.entityKey);

          if (r.status === "applied" || r.status === "duplicate") {
            const version = r.version ?? Number(r.row?.version ?? sent.baseVersion + 1);
            const next = afterApplied(current, sent.opId, version);
            if (next === "delete") {
              await db.outbox.delete(sent.entityKey);
              if (r.row) await putServerRow(sent.entity, r.row); // server-computed amounts win
            } else if (next) {
              await db.outbox.put(next);
              await this.setVersion(sent.entity, sent.entityId, version);
            }
          } else if (r.status === "conflict") {
            if (current) await db.outbox.put({ ...current, status: "conflict", lastError: "Changed on another device" });
            await db.conflicts.put({
              entityKey: sent.entityKey, entity: sent.entity, entityId: sent.entityId, tripId: sent.tripId,
              serverVersion: r.version ?? 0, serverRow: r.row ?? {}, detectedAt: new Date().toISOString(),
            });
          } else if (r.status === "retry") {
            heldBack.add(sent.entityKey);
            if (current && current.opId === sent.opId) {
              await db.outbox.put({ ...current, attempts: current.attempts + 1, lastError: r.error ?? "Waiting to retry" });
            }
          } else if (current && current.opId === sent.opId) {
            await db.outbox.put({ ...current, status: "rejected", attempts: current.attempts + 1, lastError: r.error ?? "Rejected" });
          }
        }
      });
      if (halted) throw new HaltError(halted.reason);
    }
    return heldBack.size;
  }

  private async setVersion(entity: string, id: string, version: number) {
    const db = getDb();
    if (entity === "trip") await db.trips.update(id, { version });
    else if (entity === "member") await db.members.update(id, { version });
    else if (entity === "expense") await db.expenses.update(id, { version });
    else if (entity === "claim") await db.claims.update(id, { version });
    else if (entity === "wallet") await db.wallets.update(id, { version });
    else if (entity === "topup") await db.topups.update(id, { version });
    else if (entity === "planitem") await db.planItems.update(id, { version });
    else if (entity === "plancheck") await db.planChecks.update(id, { version });
    else await db.settlements.update(id, { version });
  }

  /**
   * Downloads changes. v15: one cursor per trip (see cursors.ts) when the database has migration 015;
   * otherwise the single v14 cursor, exactly as before. Rows are applied idempotently.
   */
  private async pull() {
    const db = getDb();
    let cursor = (await getMeta<number>("cursor")) ?? 0;
    let tripCursors = await getMeta<CursorMap>("tripCursors");
    // Ask in per-trip form once per start and every 10 minutes on a schema-14 database.
    const tryTrips = this.perTrip !== false || Date.now() - this.perTripCheckedAt > 10 * 60_000;
    if (tryTrips && !tripCursors) {
      const ids = (await db.trips.toCollection().primaryKeys()) as string[];
      tripCursors = seedTripCursors(ids, cursor);
    }
    for (let page = 0; page < 100; page++) {
      const q = tryTrips && tripCursors ? `&c=${encodeURIComponent(encodeCursors(tripCursors))}` : "";
      const res = await fetch(`/api/sync/pull?since=${cursor}${q}`, { cache: "no-store", credentials: "same-origin" });
      if (res.status === 401) throw new AuthError();
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new HaltError(err.error ?? `Server error ${res.status}`);
      }
      const body = (await res.json()) as PullResponse;
      const perTrip = !!body.tripCursors;
      if (tryTrips) { this.perTrip = perTrip; this.perTripCheckedAt = Date.now(); }

      await db.transaction("rw", [db.trips, db.members, db.expenses, db.settlements, db.claims, db.wallets, db.topups, db.planItems, db.planChecks, db.history, db.outbox, db.conflicts, db.meta], async () => {
        // Never overwrite something this device hasn't finished sending.
        const pending = new Set((await db.outbox.toCollection().primaryKeys()) as string[]);
        const keep = (entity: string, row: Record<string, unknown>) => !pending.has(`${entity}:${String(row.id)}`);
        await db.trips.bulkPut(body.trips.filter((r) => keep("trip", r)).map((r) => localFromRow("trip", r) as LocalTrip));
        await db.members.bulkPut(body.members.filter((r) => keep("member", r)).map((r) => localFromRow("member", r) as LocalMember));
        await db.expenses.bulkPut(body.expenses.filter((r) => keep("expense", r)).map((r) => localFromRow("expense", r) as LocalExpense));
        await db.settlements.bulkPut(body.settlements.filter((r) => keep("settlement", r)).map((r) => localFromRow("settlement", r) as LocalSettlement));
        await db.claims.bulkPut((body.claims ?? []).filter((r) => keep("claim", r)).map((r) => localFromRow("claim", r) as LocalClaim));
        await db.wallets.bulkPut((body.wallets ?? []).filter((r) => keep("wallet", r)).map((r) => localFromRow("wallet", r) as LocalWallet));
        await db.topups.bulkPut((body.topups ?? []).filter((r) => keep("topup", r)).map((r) => localFromRow("topup", r) as LocalTopup));
        await db.planItems.bulkPut((body.planItems ?? []).filter((r) => keep("planitem", r)).map((r) => localFromRow("planitem", r) as LocalPlanItem));
        await db.planChecks.bulkPut((body.planChecks ?? []).filter((r) => keep("plancheck", r)).map((r) => localFromRow("plancheck", r) as LocalPlanCheck));
        await db.history.bulkPut(body.history.map(historyFromRow));
        if (perTrip) {
          await db.meta.put({ key: "tripCursors", value: body.tripCursors });
          await db.meta.put({ key: "organisers", value: (body.organisers ?? []).map(organiserFromRow) });
          await db.meta.put({ key: "f8", value: true });
          await this.dropLostTrips(body.visible ?? []);
        } else {
          await db.meta.put({ key: "cursor", value: body.cursor });
          if (tryTrips) await db.meta.put({ key: "f8", value: false });
        }
      });
      if (perTrip) tripCursors = body.tripCursors; else cursor = body.cursor;
      if (!body.more) break;
    }
  }

  /**
   * Trips someone else owns that this account can no longer see (the owner removed them as an
   * organiser, or deleted the trip for good) leave this phone, with anything still unsent for them.
   * Trips this account owns, or made here and not yet synced, are never touched.
   */
  private async dropLostTrips(visible: string[]) {
    const db = getDb();
    const session = await getMeta<{ userId: string }>("session");
    if (!session?.userId) return;
    const found = lostTrips(await db.trips.toArray(), visible, session.userId);
    if (found.length === 0) return;
    const lost = found.map((f) => f.trip);
    let unsent = 0;
    for (const t of lost) {
      const ids = (await db.outbox.where("tripId").equals(t.id).primaryKeys()) as string[];
      unsent += ids.length;
      await db.outbox.bulkDelete(ids);
      await db.conflicts.where("tripId").equals(t.id).delete();
      for (const table of [db.members, db.expenses, db.settlements, db.claims, db.wallets, db.topups, db.planItems, db.planChecks, db.history] as const) {
        await (table as unknown as { where(i: string): { equals(v: string): { delete(): Promise<number> } } }).where("tripId").equals(t.id).delete();
      }
      await db.trips.delete(t.id);
    }
    const removed = found.filter((f) => f.why === "removed").map((f) => f.trip.name);
    const deleted = found.filter((f) => f.why === "deleted").map((f) => f.trip.name);
    const parts = [
      removed.length ? `You're no longer an organiser of ${removed.join(", ")}, so it's gone from this phone.` : "",
      deleted.length ? `${deleted.join(", ")} no longer exists on the server, so it's gone from this phone.` : "",
      unsent > 0 ? `${unsent} change(s) not yet sent for it were discarded.` : "",
    ];
    const notice = parts.filter(Boolean).join(" ");
    // Kept for a day so it's still there after the app is reopened.
    await db.meta.put({ key: "lostNotice", value: { text: notice, at: Date.now(), tripIds: lost.map((t) => t.id), kind: removed.length ? "removed" : "deleted" } });
    this.set({ notice });
  }
}

export const syncEngine = new SyncEngine();
