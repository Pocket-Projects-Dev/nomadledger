import { randomUUID } from "node:crypto";
import { DriveError, TooBigError, isGoogleFile, type DriveApi, type DriveFile } from "./api.ts";
import { actionKey, movesFile, titleFromName, withSuffix, type Action, type Mapping, type Skip } from "./plan.ts";
import { safeFileName, typeOf, type FileType } from "../plan/fileinfo.ts";
import { OpSchema } from "../sync/schema.ts";

/**
 * Carries out the actions planSync decided, a few files per call. Everything it needs comes in
 * through deps, so tests run it against fakes. Cards are created and changed with the same
 * nl_apply_plan_op a phone uses (versions, conflict checks and sync numbers stay right).
 */

/** A plan item as the database has it now (camelCase). */
export type ItemRow = {
  id: string;
  kind: string;
  parentId: string | null;
  area: string | null;
  title: string;
  note: string | null;
  url: string | null;
  startsOn: string | null;
  endsOn: string | null;
  scope: string | null;
  assigneeIds: string[];
  position: number;
  lat: number | null;
  lng: number | null;
  filePath: string | null;
  fileName: string | null;
  fileType: string | null;
  fileSize: number | null;
  version: number;
  deleted: boolean;
};

export type OpResult = { status: string; version?: number; row?: Record<string, unknown>; error?: string };

export type RunDeps = {
  tripId: string;
  drive: Pick<DriveApi, "download" | "exportPdf" | "upload" | "updateMedia">;
  storage: { download(path: string): Promise<Uint8Array>; upload(path: string, bytes: Uint8Array, type: FileType): Promise<void> };
  getItem(id: string): Promise<ItemRow | null>;
  applyOp(op: Record<string, unknown>): Promise<OpResult>;
  saveMapping(m: Mapping): Promise<void>;
  /** The card no longer points at this Drive file (the file stays in Drive, ignored). */
  detach(driveFileId: string): Promise<void>;
  nextPosition(): number;
  now(): number;
};

export type BatchResult = { added: number; updated: number; uploaded: number; skipped: Skip[]; failed: string[]; remaining: number };

class SkipError extends Error {}

function rowToData(tripId: string, r: ItemRow) {
  return {
    tripId, kind: r.kind, parentId: r.parentId, area: r.area, title: r.title, note: r.note, url: r.url,
    startsOn: r.startsOn, endsOn: r.endsOn, scope: r.scope, assigneeIds: r.assigneeIds, position: r.position,
    lat: r.lat, lng: r.lng, filePath: r.filePath, fileName: r.fileName, fileType: r.fileType, fileSize: r.fileSize,
  };
}

function makeOp(itemId: string, baseVersion: number, data: Record<string, unknown>) {
  const op = { opId: randomUUID(), entity: "planitem", entityId: itemId, baseVersion, deleted: false, clientTs: new Date().toISOString(), data };
  const parsed = OpSchema.safeParse(op);
  if (!parsed.success) throw new SkipError(`The card wouldn't be valid (${parsed.error.issues[0]?.path.join(".") ?? "data"}).`);
  return op;
}

/** Downloads (or exports to PDF) a Drive file and puts it in the trip-files bucket for this card. */
async function pullFile(deps: RunDeps, file: DriveFile, itemId: string) {
  let bytes: Uint8Array;
  let name = file.name;
  let type: FileType | null;
  try {
    if (isGoogleFile(file.mimeType)) {
      bytes = await deps.drive.exportPdf(file.id);
      name = `${titleFromName(file.name)}.pdf`;
      type = "application/pdf";
    } else {
      bytes = await deps.drive.download(file.id);
      type = typeOf({ name: file.name, type: file.mimeType });
    }
  } catch (e) {
    if (e instanceof TooBigError) throw new SkipError("Over 4 MB. Compress it, or keep it in Drive only.");
    if (e instanceof DriveError && (e.status === 403 || e.status === 404)) throw new SkipError("Couldn't read it from Drive (no access, or it's gone).");
    throw e;
  }
  if (!type) throw new SkipError("Only PDFs and photos (JPG, PNG, WebP, HEIC).");
  if (bytes.byteLength === 0) throw new SkipError("Empty file.");
  const fileName = name.slice(0, 200);
  const path = `${deps.tripId}/${itemId}/${deps.now().toString(36)}-${safeFileName(fileName)}`;
  await deps.storage.upload(path, bytes, type);
  return { filePath: path, fileName, fileType: type, fileSize: bytes.byteLength };
}

/** Applies a change to an existing card, re-reading it once if a phone changed it in between. */
async function changeCard(deps: RunDeps, itemId: string, patch: (r: ItemRow) => Record<string, unknown>): Promise<ItemRow> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const row = await deps.getItem(itemId);
    if (!row || row.deleted) throw new SkipError("Its card was removed in the app.");
    const res = await deps.applyOp(makeOp(itemId, row.version, { ...rowToData(deps.tripId, row), ...patch(row) }));
    if (res.status === "applied" || res.status === "duplicate") return row;
    if (res.status !== "conflict") throw new Error(res.error ?? `Card change ${res.status}`);
  }
  throw new Error("The card kept changing; try again.");
}

/** Keeps the app's version of a card's file in Drive before Drive's version replaces it. */
async function keepAppCopy(deps: RunDeps, itemId: string, parentId: string) {
  const row = await deps.getItem(itemId);
  if (!row?.filePath || !row.fileType) return;
  const bytes = await deps.storage.download(row.filePath);
  const up = await deps.drive.upload({ name: withSuffix(row.fileName ?? row.title, " (app copy)"), mimeType: row.fileType, parentId, appProperties: { nlTrip: deps.tripId, nlCopyOf: itemId } }, bytes);
  await deps.saveMapping({ driveFileId: up.id, itemId: null, driveMd5: up.md5Checksum ?? null, driveModified: up.modifiedTime ?? null, itemFilePath: null, origin: "app" });
}

async function pushFile(deps: RunDeps, itemId: string, parentId: string, name: string, replaces: string | null) {
  const row = await deps.getItem(itemId);
  if (!row || row.deleted || !row.filePath || !row.fileType) throw new SkipError("Its file was removed in the app.");
  const bytes = await deps.storage.download(row.filePath);
  const up = await deps.drive.upload({ name, mimeType: row.fileType, parentId, appProperties: { nlTrip: deps.tripId, nlItem: itemId } }, bytes);
  if (replaces) await deps.detach(replaces);
  await deps.saveMapping({ driveFileId: up.id, itemId, driveMd5: up.md5Checksum ?? null, driveModified: up.modifiedTime ?? null, itemFilePath: row.filePath, origin: "app" });
}

/** One action. Returns which counter it adds to. */
export async function runAction(a: Action, deps: RunDeps): Promise<"added" | "updated" | "uploaded" | null> {
  const mapFrom = (file: DriveFile, itemId: string, itemFilePath: string | null, origin: Mapping["origin"]): Mapping =>
    ({ driveFileId: file.id, itemId, driveMd5: file.md5Checksum ?? null, driveModified: file.modifiedTime ?? null, itemFilePath, origin });

  switch (a.type) {
    case "create": {
      const info = await pullFile(deps, a.file, a.itemId);
      const res = await deps.applyOp(makeOp(a.itemId, 0, {
        tripId: deps.tripId, kind: "doc", parentId: null, area: null, title: a.title, note: null, url: null, startsOn: null, endsOn: null,
        scope: null, assigneeIds: a.assigneeIds, position: deps.nextPosition(), ...info,
      }));
      if (res.status === "applied" || res.status === "duplicate") {
        await deps.saveMapping(mapFrom(a.file, a.itemId, info.filePath, "drive"));
        return "added";
      }
      if (res.status === "conflict") {
        // The card already exists (a sync that stopped half-way, or two at once): just remember the pair.
        const cur = await deps.getItem(a.itemId);
        await deps.saveMapping(mapFrom(a.file, a.itemId, cur?.filePath ?? null, "drive"));
        return null;
      }
      throw new Error(res.error ?? `Card ${res.status}`);
    }
    case "attach":
    case "refresh": {
      if (a.appCopy) await keepAppCopy(deps, a.itemId, a.copyParentId);
      const info = await pullFile(deps, a.file, a.itemId);
      await changeCard(deps, a.itemId, () => info);
      await deps.saveMapping(mapFrom(a.file, a.itemId, info.filePath, a.type === "refresh" ? a.origin : "drive"));
      return a.type === "attach" ? "added" : "updated";
    }
    case "link": {
      const row = await deps.getItem(a.itemId);
      await deps.saveMapping(mapFrom(a.file, a.itemId, row?.filePath ?? null, "app"));
      return null;
    }
    case "upload":
      await pushFile(deps, a.itemId, a.parentId, a.name, a.replaces);
      return "uploaded";
    case "update": {
      const row = await deps.getItem(a.itemId);
      if (!row || row.deleted || !row.filePath || !row.fileType) throw new SkipError("Its file was removed in the app.");
      const bytes = await deps.storage.download(row.filePath);
      try {
        const up = await deps.drive.updateMedia(a.driveFileId, bytes, row.fileType);
        await deps.saveMapping({ driveFileId: a.driveFileId, itemId: a.itemId, driveMd5: up.md5Checksum ?? null, driveModified: up.modifiedTime ?? null, itemFilePath: row.filePath, origin: "app" });
      } catch (e) {
        // Gone, or not ours to write any more: put it in Drive as a new file instead.
        if (!(e instanceof DriveError) || (e.status !== 403 && e.status !== 404)) throw e;
        await pushFile(deps, a.itemId, a.parentId, a.name, a.driveFileId);
      }
      return "uploaded";
    }
  }
}

/**
 * Runs actions in order until `limit` files have moved or the time budget is spent.
 * A failed action is reported once and remembered in `failed` (the cursor), so the client's loop moves past it.
 */
export async function runBatch(actions: Action[], deps: RunDeps, opts: { limit: number; failed: Set<string>; deadline: number; nameOf?: (a: Action) => string }): Promise<BatchResult> {
  const out: BatchResult = { added: 0, updated: 0, uploaded: 0, skipped: [], failed: [...opts.failed], remaining: 0 };
  const todo = actions.filter((a) => !opts.failed.has(actionKey(a)));
  let moved = 0;
  let i = 0;
  for (; i < todo.length; i++) {
    const a = todo[i];
    if (moved >= opts.limit || deps.now() > opts.deadline) break;
    if (movesFile(a)) moved++;
    try {
      const c = await runAction(a, deps);
      if (c) out[c]++;
    } catch (e) {
      out.failed.push(actionKey(a));
      const name = opts.nameOf?.(a) ?? ("file" in a ? a.file.name : "A document");
      out.skipped.push({ name, reason: e instanceof SkipError ? e.message : `Couldn't sync: ${e instanceof Error ? e.message : "unknown error"}` });
    }
  }
  out.remaining = todo.length - i;
  return out;
}
