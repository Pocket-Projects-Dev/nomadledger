import { DriveError, FOLDER, SHEET, fileUrl, type DriveApi, type DriveFile } from "./api.ts";

/**
 * Files the app keeps up to date in the trip's Drive folder, inside Backups/ (never shared; the
 * Drive → app sync skips it like the app's other folders):
 *  - "backup": the whole-account backup file (the same one Settings → Backup downloads). Updated in
 *    place, so Drive's version history keeps older copies.
 *  - "sheet": a Google Sheet of the trip's expenses, payments and balances (the Insights CSV), refreshed on every sync.
 * Found again by their tags, so nothing new is stored in the database.
 */
export type ExportKind = "backup" | "sheet";
export const EXPORT_KINDS: ExportKind[] = ["backup", "sheet"];
export const MAX_EXPORT_CHARS = 4_000_000;

type Api = Pick<DriveApi, "listChildren" | "createFolder" | "upload" | "updateMedia" | "setAppProperties">;

export async function backupsFolder(api: Api, rootId: string, tripId: string): Promise<string> {
  const kids = await api.listChildren(rootId);
  const found = kids.find((f) => f.mimeType === FOLDER && f.appProperties?.nlTrip === tripId && f.appProperties?.nlRole === "backups");
  return (found ?? (await api.createFolder("Backups", rootId, { nlTrip: tripId, nlRole: "backups" }))).id;
}

export function exportMeta(kind: ExportKind, tripName: string) {
  return kind === "sheet"
    ? { name: `${tripName} · expenses`, media: "text/csv", target: SHEET as string | undefined }
    : { name: "NomadLedger backup (all trips).json", media: "application/json", target: undefined as string | undefined };
}

/** Creates or refreshes one export. Returns where it is. */
export async function saveExport(api: Api, o: { rootId: string; tripId: string; tripName: string; kind: ExportKind; content: string }): Promise<{ id: string; url: string }> {
  const folder = await backupsFolder(api, o.rootId, o.tripId);
  const meta = exportMeta(o.kind, o.tripName);
  const text = o.kind === "sheet" ? o.content.replace(/^﻿/, "") : o.content; // Sheets doesn't need Excel's BOM
  const bytes = new TextEncoder().encode(text);
  const mine = (await api.listChildren(folder))
    .filter((f) => f.appProperties?.nlTrip === o.tripId && f.appProperties?.nlRole === o.kind)
    .sort((a, b) => (b.modifiedTime ?? "").localeCompare(a.modifiedTime ?? ""));
  const current: DriveFile | undefined = mine[0];
  if (current) {
    try {
      await api.updateMedia(current.id, bytes, meta.media);
      return { id: current.id, url: fileUrl(current) };
    } catch (e) {
      if (!(e instanceof DriveError) || ![400, 403, 404].includes(e.status)) throw e;
      // Can't refresh that one: untag it (best effort) so the new copy is the one used from now on.
      await api.setAppProperties(current.id, { nlRole: null }).catch(() => undefined);
    }
  }
  const made = await api.upload({ name: meta.name, mimeType: meta.media, targetMimeType: meta.target, parentId: folder, appProperties: { nlTrip: o.tripId, nlRole: o.kind } }, bytes);
  return { id: made.id, url: fileUrl({ id: made.id, mimeType: made.mimeType ?? meta.target ?? meta.media }) };
}

/** Per person: is their folder shared yet, and how many files are in it. */
export async function folderStatus(api: Pick<DriveApi, "listChildren" | "listIn">, rootId: string, memberFolders: Record<string, string>) {
  const ids = Object.values(memberFolders);
  const [kids, files] = await Promise.all([api.listChildren(rootId), api.listIn(ids)]);
  const counts = new Map<string, number>();
  for (const f of files) for (const p of f.parents ?? []) if (ids.includes(p)) counts.set(p, (counts.get(p) ?? 0) + 1);
  return Object.fromEntries(Object.entries(memberFolders).map(([memberId, id]) => {
    const folder = kids.find((k) => k.id === id);
    return [memberId, { exists: !!folder, shared: !!folder?.shared, files: counts.get(id) ?? 0 }];
  })) as Record<string, { exists: boolean; shared: boolean; files: number }>;
}
