import "server-only";
import { getAdminSupabase } from "../supabase/admin";
import { getServerSupabase, requireUser } from "../supabase/server";
import { DriveError, FOLDER, driveApi, type DriveApi, type DriveFile } from "./api.ts";
import { decryptToken, encryptToken } from "./crypto.ts";
import { GoogleAuthError, oauthEnv, refreshAccess } from "./oauth.ts";
import { planSync, type DocItem, type Mapping, type PlanMember, type Tree, type TreeFile } from "./plan.ts";
import { runBatch, type ItemRow } from "./run.ts";
import type { FileType } from "../plan/fileinfo.ts";

/**
 * Server side of Drive sync. The owner's own sign-in does everything the app could do itself
 * (read the plan, upload to the private bucket, change cards through nl_apply_plan_op).
 * The secret-key client touches only the two Drive tables, and only after the trip is confirmed as theirs.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BUCKET = "trip-files";
export const FILES_PER_CALL = 6;
const TIME_BUDGET_MS = 40_000; // the function may run 60 s; leave room to finish the file in hand

type UserClient = Awaited<ReturnType<typeof getServerSupabase>>;
type AdminClient = NonNullable<ReturnType<typeof getAdminSupabase>>;
export type Owner = { supabase: UserClient; admin: AdminClient; userId: string; tripId: string };

export type LinkRow = {
  trip_id: string;
  owner_id: string;
  account_email: string | null;
  refresh_token_enc: string;
  root_folder_id: string | null;
  everyone_folder_id: string | null;
  member_folders: Record<string, string> | null;
  last_sync_at: string | null;
  last_error: string | null;
};

/** Signed in, and the trip is theirs (nl_owns_trip). */
export async function ownerOf(tripId: string | null | undefined): Promise<{ ok: true; owner: Owner } | { ok: false; status: number; error: string }> {
  if (!tripId || !UUID.test(tripId)) return { ok: false, status: 400, error: "Which trip?" };
  const supabase = await getServerSupabase();
  const auth = await requireUser(supabase);
  if (!auth.ok) return { ok: false, status: auth.status, error: auth.error };
  const { data: owns, error } = await supabase.rpc("nl_owns_trip", { t: tripId });
  if (error) return { ok: false, status: 503, error: "Database unreachable. Try again in a minute." };
  if (owns !== true) return { ok: false, status: 404, error: "Trip not found" };
  const admin = getAdminSupabase();
  if (!admin) return { ok: false, status: 503, error: "SUPABASE_SECRET_KEY isn't set in Vercel." };
  return { ok: true, owner: { supabase, admin, userId: auth.userId, tripId } };
}

const missingTable = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === "42P01" || e.code === "PGRST205" || /does not exist|schema cache/i.test(e.message ?? ""));

export async function loadLink(o: Owner): Promise<{ link: LinkRow | null; needsMigration: boolean }> {
  const { data, error } = await o.admin.from("drive_links").select("*").eq("trip_id", o.tripId).maybeSingle();
  if (missingTable(error)) return { link: null, needsMigration: true };
  if (error) throw new Error("Database unreachable. Try again in a minute.");
  return { link: (data as LinkRow | null) ?? null, needsMigration: false };
}

export async function setLink(o: Owner, patch: Partial<LinkRow>) {
  await o.admin.from("drive_links").update(patch).eq("trip_id", o.tripId);
}

/** A fresh access token; marks the link "reconnect" if Google says the permission is gone. */
export async function accessFor(o: Owner, link: LinkRow): Promise<DriveApi> {
  const env = oauthEnv();
  if (!env) throw new GoogleAuthError("Drive isn't set up on the server.", "config");
  let refresh: string;
  try {
    refresh = decryptToken(link.refresh_token_enc);
  } catch {
    await setLink(o, { last_error: "reconnect" });
    throw new GoogleAuthError("The saved Drive permission can't be read (was the Supabase secret key changed?). Reconnect Drive.", "reconnect");
  }
  try {
    const { accessToken, newRefreshToken } = await refreshAccess(env, refresh);
    if (newRefreshToken) await setLink(o, { refresh_token_enc: encryptToken(newRefreshToken) });
    return driveApi(accessToken);
  } catch (e) {
    if (e instanceof GoogleAuthError && e.kind === "reconnect") await setLink(o, { last_error: "reconnect" });
    throw e;
  }
}

type Member = PlanMember & { deleted?: boolean };

async function liveMembers(o: Owner): Promise<Member[]> {
  const { data, error } = await o.supabase.from("members").select("id, display_name, is_owner").eq("trip_id", o.tripId).eq("deleted", false);
  if (error) throw new Error("Couldn't read the trip's people.");
  return (data ?? []).map((m) => ({ id: String(m.id), displayName: String(m.display_name), isOwner: !!m.is_owner }));
}

const isFolder = (f: DriveFile | null | undefined): f is DriveFile => !!f && f.mimeType === FOLDER && !f.trashed;

/**
 * Finds or makes NomadLedger · <trip>/ with Everyone/ and one folder per person. Folders are tagged
 * (appProperties), so after a reconnect the same folders are found again instead of duplicated.
 * New people get their folder here. Returns what's in the top folder too.
 */
export async function ensureTree(o: Owner, api: DriveApi, link: LinkRow, members: Member[]) {
  const tag = (extra: Record<string, string>) => ({ nlTrip: o.tripId, ...extra });
  let root = link.root_folder_id ? await api.get(link.root_folder_id) : null;
  if (!isFolder(root)) {
    root = (await api.findTagged(tag({ nlRole: "root" })))[0] ?? null;
    if (!isFolder(root)) {
      const { data: trip } = await o.supabase.from("trips").select("name").eq("id", o.tripId).maybeSingle();
      root = await api.createFolder(`NomadLedger · ${String(trip?.name ?? "Trip")}`, null, tag({ nlRole: "root" }));
    }
  }
  const rootChildren = await api.listChildren(root.id);
  const folders = rootChildren.filter(isFolder);
  const mine = (f: DriveFile) => f.appProperties?.nlTrip === o.tripId;

  const everyone =
    folders.find((f) => f.id === link.everyone_folder_id) ??
    folders.find((f) => mine(f) && f.appProperties?.nlRole === "everyone") ??
    (await api.createFolder("Everyone", root.id, tag({ nlRole: "everyone" })));

  const memberFolders: Record<string, string> = {};
  const saved = link.member_folders ?? {};
  for (const m of members) {
    const f =
      folders.find((x) => x.id === saved[m.id]) ??
      folders.find((x) => mine(x) && x.appProperties?.nlMember === m.id) ??
      (await api.createFolder(m.displayName, root.id, tag({ nlRole: "member", nlMember: m.id })));
    memberFolders[m.id] = f.id;
  }

  const changed = root.id !== link.root_folder_id || everyone.id !== link.everyone_folder_id ||
    JSON.stringify(Object.entries(memberFolders).sort()) !== JSON.stringify(Object.entries(saved).sort());
  if (changed) await setLink(o, { root_folder_id: root.id, everyone_folder_id: everyone.id, member_folders: memberFolders });
  return { rootId: root.id, everyoneId: everyone.id, memberFolders, rootChildren };
}

async function buildTree(o: Owner, api: DriveApi, link: LinkRow, members: Member[]): Promise<Tree> {
  const t = await ensureTree(o, api, link, members);
  const appFolders = new Set([t.everyoneId, ...Object.values(t.memberFolders)]);
  // Folders this app made for people no longer on the trip: left alone, not read.
  const ignore = (f: DriveFile) => appFolders.has(f.id) || (f.mimeType === FOLDER && f.appProperties?.nlTrip === o.tripId);
  const files: TreeFile[] = t.rootChildren.filter((f) => !ignore(f)).map((f) => ({ ...f, place: { kind: "top" } }));
  const lists = await Promise.all([
    api.listChildren(t.everyoneId).then((fs) => fs.map((f): TreeFile => ({ ...f, place: { kind: "everyone" } }))),
    ...Object.entries(t.memberFolders).map(([memberId, id]) => api.listChildren(id).then((fs) => fs.map((f): TreeFile => ({ ...f, place: { kind: "member", memberId } })))),
  ]);
  return { rootId: t.rootId, everyoneId: t.everyoneId, memberFolders: t.memberFolders, files: files.concat(...lists) };
}

const ITEM_COLS = "id, kind, parent_id, area, title, note, url, starts_on, ends_on, scope, assignee_ids, position, lat, lng, file_path, file_name, file_type, file_size, version, deleted";

function toItem(r: Record<string, unknown>): ItemRow {
  const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  const str = (v: unknown) => (v === null || v === undefined ? null : String(v));
  return {
    id: String(r.id), kind: String(r.kind), parentId: str(r.parent_id), area: str(r.area), title: String(r.title), note: str(r.note), url: str(r.url),
    startsOn: str(r.starts_on), endsOn: str(r.ends_on), scope: str(r.scope),
    assigneeIds: Array.isArray(r.assignee_ids) ? (r.assignee_ids as unknown[]).map(String) : [],
    position: Number(r.position ?? 0), lat: num(r.lat), lng: num(r.lng), filePath: str(r.file_path), fileName: str(r.file_name),
    fileType: str(r.file_type), fileSize: num(r.file_size), version: Number(r.version ?? 1), deleted: !!r.deleted,
  };
}

export type SyncResult = { done: boolean; cursor: string; added: number; updated: number; uploaded: number; skipped: Array<{ name: string; reason: string }> };

export const encodeCursor = (failed: string[]) => Buffer.from(JSON.stringify({ f: failed.slice(-200) })).toString("base64url");
export function decodeCursor(c: unknown): Set<string> {
  if (typeof c !== "string" || c.length > 20000) return new Set();
  try {
    const j = JSON.parse(Buffer.from(c, "base64url").toString("utf8")) as { f?: unknown };
    return new Set(Array.isArray(j.f) ? j.f.filter((x): x is string => typeof x === "string").slice(0, 200) : []);
  } catch {
    return new Set();
  }
}

/** Two syncs at once wait for each other. Returns false if another one holds the lock. */
export async function lock(o: Owner): Promise<boolean> {
  const now = new Date();
  const until = new Date(now.getTime() + 75_000).toISOString();
  const { data } = await o.admin.from("drive_links").update({ sync_lock_until: until })
    .eq("trip_id", o.tripId).or(`sync_lock_until.is.null,sync_lock_until.lt."${now.toISOString()}"`).select("trip_id");
  return !!data?.length;
}
export async function unlock(o: Owner) {
  await o.admin.from("drive_links").update({ sync_lock_until: null }).eq("trip_id", o.tripId);
}

/** One round of sync: up to FILES_PER_CALL files. The app calls again with the cursor until done. */
export async function syncOnce(o: Owner, link: LinkRow, cursor: unknown): Promise<SyncResult> {
  const started = Date.now();
  const api = await accessFor(o, link);
  const members = await liveMembers(o);
  const tree = await buildTree(o, api, link, members);

  const [{ data: docRows, error: dErr }, { data: top, error: pErr }, { data: mapRows, error: mErr }] = await Promise.all([
    o.supabase.from("plan_items").select(ITEM_COLS).eq("trip_id", o.tripId).eq("kind", "doc").eq("deleted", false),
    o.supabase.from("plan_items").select("position").eq("trip_id", o.tripId).order("position", { ascending: false }).limit(1),
    o.admin.from("drive_files").select("*").eq("trip_id", o.tripId),
  ]);
  if (dErr || pErr || mErr) throw new Error("Couldn't read the plan. Try again in a minute.");
  const docs: DocItem[] = (docRows ?? []).map((r) => toItem(r as Record<string, unknown>));
  const titleOf = new Map(docs.map((d) => [d.id, d.title]));
  const mappings: Mapping[] = (mapRows ?? []).map((r) => ({
    driveFileId: String(r.drive_file_id), itemId: r.item_id ? String(r.item_id) : null, driveMd5: r.drive_md5 ?? null,
    driveModified: r.drive_modified ?? null, itemFilePath: r.item_file_path ?? null, origin: r.origin === "app" ? "app" : "drive",
  }));
  let position = Number(top?.[0]?.position ?? -1) + 1;

  const plan = planSync({ tripId: o.tripId, tree, members, docs, mappings });
  const result = await runBatch(plan.actions, {
    tripId: o.tripId,
    drive: api,
    storage: {
      async download(path) {
        const { data, error } = await o.supabase.storage.from(BUCKET).download(path);
        if (error || !data) throw new Error("Couldn't read the app's copy of the file.");
        return new Uint8Array(await data.arrayBuffer());
      },
      async upload(path, bytes: Uint8Array, type: FileType) {
        const { error } = await o.supabase.storage.from(BUCKET).upload(path, bytes, { contentType: type, upsert: false, cacheControl: "3600" });
        if (error) throw new Error(`Saving the file failed: ${error.message}`);
      },
    },
    async getItem(id) {
      const { data, error } = await o.supabase.from("plan_items").select(ITEM_COLS).eq("id", id).eq("trip_id", o.tripId).maybeSingle();
      if (error) throw new Error("Couldn't read the card.");
      return data ? toItem(data as Record<string, unknown>) : null;
    },
    async applyOp(op) {
      const { data, error } = await o.supabase.rpc("nl_apply_plan_op", { p_op: op });
      if (error) throw new Error(`Saving the card failed: ${error.message}`);
      return (data ?? { status: "rejected" }) as { status: string };
    },
    async saveMapping(m) {
      const { error } = await o.admin.from("drive_files").upsert({
        trip_id: o.tripId, drive_file_id: m.driveFileId, item_id: m.itemId, drive_md5: m.driveMd5, drive_modified: m.driveModified,
        item_file_path: m.itemFilePath, origin: m.origin, updated_at: new Date().toISOString(),
      }, { onConflict: "trip_id,drive_file_id" });
      if (error) throw new Error(`Remembering the file failed: ${error.message}`);
    },
    async detach(driveFileId) {
      await o.admin.from("drive_files").update({ item_id: null, updated_at: new Date().toISOString() }).eq("trip_id", o.tripId).eq("drive_file_id", driveFileId);
    },
    nextPosition: () => position++,
    now: () => Date.now(),
  }, {
    limit: FILES_PER_CALL,
    failed: decodeCursor(cursor),
    deadline: started + TIME_BUDGET_MS,
    nameOf: (a) => ("file" in a ? a.file.name : titleOf.get(a.itemId) ?? "A document"),
  });

  const done = result.remaining === 0;
  await setLink(o, done ? { last_sync_at: new Date().toISOString(), last_error: null } : { last_error: null });
  return {
    done, cursor: encodeCursor(result.failed), added: result.added, updated: result.updated, uploaded: result.uploaded,
    skipped: done ? [...plan.skips, ...result.skipped] : result.skipped,
  };
}

/** A message for the owner, and whether to store it on the link. */
export function explain(e: unknown): { status: number; error: string } {
  if (e instanceof GoogleAuthError) return { status: e.kind === "reconnect" ? 401 : 502, error: e.kind === "reconnect" ? "reconnect" : e.message };
  if (e instanceof DriveError) return { status: 502, error: e.message };
  return { status: 500, error: e instanceof Error ? e.message : "Drive sync failed" };
}
