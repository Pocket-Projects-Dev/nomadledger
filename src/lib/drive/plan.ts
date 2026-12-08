import { v5 as uuidv5 } from "uuid";
import { EXPORTABLE, FOLDER, SHORTCUT, isGoogleFile, type DriveFile } from "./api.ts";
import { MAX_BYTES, typeOf } from "../plan/fileinfo.ts";

/**
 * Decides what one Drive sync does. Pure: no network, no database. Rules (DECISIONS, v11):
 *  - Folder = who can open the card, decided ONCE when the card is made:
 *      Everyone/<file> → everyone · <Person>/<file> → only that person ·
 *      top-level file named like an existing card → that card (keeps its lock) · any other top-level file → only the owner.
 *  - Moving a file between folders later doesn't change the card's lock (the app is the source of truth for locks).
 *  - Deletes never propagate, either way.
 *  - Both sides changed since the last sync → Drive wins; the app's version goes to Drive as "<name> (app copy)".
 *  - The app writes to a person's shared folder only for cards locked to exactly that person.
 */

export type Place = { kind: "everyone" } | { kind: "member"; memberId: string } | { kind: "top" };
export type TreeFile = DriveFile & { place: Place };
export type Tree = {
  rootId: string;
  everyoneId: string;
  /** Live members only. */
  memberFolders: Record<string, string>;
  /** Everything listed directly in the top folder (minus the app's own folders), Everyone/ and each person's folder. */
  files: TreeFile[];
};
export type PlanMember = { id: string; displayName: string; isOwner: boolean };
export type DocItem = {
  id: string;
  title: string;
  assigneeIds: string[];
  filePath: string | null;
  fileName: string | null;
  fileType: string | null;
  fileSize: number | null;
};
export type Mapping = {
  driveFileId: string;
  itemId: string | null;
  driveMd5: string | null;
  driveModified: string | null;
  itemFilePath: string | null;
  origin: "drive" | "app";
};

export type Action =
  | { type: "create"; file: TreeFile; itemId: string; title: string; assigneeIds: string[] }
  /** A top-level file named like an existing card. appCopy: the card already had a file from the app. */
  | { type: "attach"; file: TreeFile; itemId: string; appCopy: boolean; copyParentId: string }
  /** Changed in Drive. appCopy: changed in the app too, so the app's version is kept in Drive. */
  | { type: "refresh"; file: TreeFile; itemId: string; appCopy: boolean; copyParentId: string; origin: Mapping["origin"] }
  /** A file this app uploaded earlier (tagged with the card's id) but the map lost: just remember it. */
  | { type: "link"; file: TreeFile; itemId: string }
  /** App → Drive: a new file. replaces = the Drive file the card pointed at before (left in Drive, no longer synced). */
  | { type: "upload"; itemId: string; parentId: string; name: string; replaces: string | null }
  /** App → Drive: new content for a file this app made, already in the right folder. */
  | { type: "update"; itemId: string; driveFileId: string; parentId: string; name: string };
export type Skip = { name: string; reason: string };

const NS = "3b8a3a52-8f61-4f0e-9f7d-6d2b1c0e5a77";
/** The same Drive file always becomes the same card id, so two syncs racing can't make two cards. */
export const cardIdFor = (tripId: string, driveFileId: string) => uuidv5(`drive:${tripId}:${driveFileId}`, NS);

export const actionKey = (a: Action) => `${a.type}:${"file" in a ? a.file.id : a.itemId}`;
export const movesFile = (a: Action) => a.type !== "link";

/** "Acko policy (PDF).pdf" → "Acko policy (PDF)". Google Docs have no extension. */
export function titleFromName(name: string): string {
  const t = name.replace(/\.[a-z0-9]{1,5}$/i, "").replace(/\s+/g, " ").trim();
  return (t || "Document").slice(0, 120);
}

/** For matching names to card titles: case, accents, punctuation and spacing don't matter. */
export function normalise(s: string): string {
  return s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** "Acko.pdf" + " (app copy)" → "Acko (app copy).pdf" */
export function withSuffix(name: string, suffix: string): string {
  const m = /\.[a-z0-9]{1,5}$/i.exec(name);
  return m ? `${name.slice(0, -m[0].length)}${suffix}${m[0]}` : `${name}${suffix}`;
}

/** Why a Drive file can't become a card, or null if it can (Google Docs etc. count: they're exported as PDF). */
export function skipReason(f: DriveFile): string | null {
  if (f.mimeType === FOLDER) return "Folder inside a folder: not read. Put files straight into the folder.";
  if (f.mimeType === SHORTCUT) return "Shortcut: not read. Put the file itself in the folder.";
  if (isGoogleFile(f.mimeType)) return EXPORTABLE.has(f.mimeType) ? null : "This kind of Google file can't be turned into a PDF.";
  if (!typeOf({ name: f.name, type: f.mimeType })) return "Only PDFs and photos (JPG, PNG, WebP, HEIC).";
  const size = Number(f.size ?? "NaN");
  if (Number.isFinite(size) && size > MAX_BYTES) return "Over 4 MB. Compress it, or keep it in Drive only.";
  if (size === 0) return "Empty file.";
  return null;
}

/** Changed in Drive since the last sync? md5 for normal files; Google Docs have none, so their modified time. */
export function driveChanged(f: DriveFile, m: Mapping): boolean {
  if (f.md5Checksum) return f.md5Checksum !== m.driveMd5;
  return (f.modifiedTime ?? "") !== (m.driveModified ?? "");
}

export const placeKey = (p: Place) => (p.kind === "member" ? `member:${p.memberId}` : p.kind);

/** Where the app puts a card's file in Drive, from who can open it. */
export function folderFor(item: Pick<DocItem, "assigneeIds">, ownerMemberId: string | null, tree: Pick<Tree, "rootId" | "everyoneId" | "memberFolders">): { place: Place; parentId: string } {
  const a = item.assigneeIds;
  if (a.length === 0) return { place: { kind: "everyone" }, parentId: tree.everyoneId };
  if (a.length === 1 && a[0] !== ownerMemberId && tree.memberFolders[a[0]]) {
    return { place: { kind: "member", memberId: a[0] }, parentId: tree.memberFolders[a[0]] };
  }
  return { place: { kind: "top" }, parentId: tree.rootId };
}

function lockFor(place: Place, ownerMemberId: string): string[] {
  if (place.kind === "everyone") return [];
  if (place.kind === "member") return [place.memberId];
  return [ownerMemberId];
}

export function planSync(input: {
  tripId: string;
  tree: Tree;
  members: PlanMember[];
  docs: DocItem[];
  mappings: Mapping[];
}): { actions: Action[]; skips: Skip[] } {
  const { tripId, tree, docs, mappings } = input;
  const owner = input.members.find((m) => m.isOwner)?.id ?? null;
  const docById = new Map(docs.map((d) => [d.id, d]));
  const byFile = new Map(mappings.map((m) => [m.driveFileId, m]));
  const mappedItems = new Set(mappings.map((m) => m.itemId).filter((x): x is string => !!x));
  const claimed = new Set<string>(); // cards given a Drive file in this run
  const seen = new Set<string>(); // Drive files in the tree
  const fromDrive: Action[] = [];
  const toDrive: Action[] = [];
  const skips: Skip[] = [];

  for (const f of tree.files) {
    seen.add(f.id);
    const m = byFile.get(f.id);

    if (m) {
      // Known file. No card (an "(app copy)", or detached) or a removed card: leave it alone.
      const item = m.itemId ? docById.get(m.itemId) : undefined;
      if (!item) continue;
      const dChanged = driveChanged(f, m);
      const aChanged = (item.filePath ?? null) !== (m.itemFilePath ?? null);
      if (dChanged) {
        const why = skipReason(f);
        if (why) { skips.push({ name: f.name, reason: why }); continue; }
        claimed.add(item.id);
        fromDrive.push({ type: "refresh", file: f, itemId: item.id, appCopy: aChanged && !!item.filePath, copyParentId: folderFor(item, owner, tree).parentId, origin: m.origin });
      } else if (aChanged && item.filePath) {
        const target = folderFor(item, owner, tree);
        if (m.origin === "app" && placeKey(target.place) === placeKey(f.place)) {
          toDrive.push({ type: "update", itemId: item.id, driveFileId: f.id, parentId: target.parentId, name: item.fileName ?? item.title });
        } else {
          const name = item.fileName ?? item.title;
          toDrive.push({ type: "upload", itemId: item.id, parentId: target.parentId, name: m.origin === "drive" ? withSuffix(name, " (from app)") : name, replaces: f.id });
        }
      }
      continue;
    }

    // New to the app.
    const tagged = f.appProperties?.nlTrip === tripId ? f.appProperties?.nlItem : undefined;
    if (tagged && docById.has(tagged) && !mappedItems.has(tagged) && !claimed.has(tagged)) {
      claimed.add(tagged);
      fromDrive.push({ type: "link", file: f, itemId: tagged });
      continue;
    }
    const why = skipReason(f);
    if (why) { skips.push({ name: f.name, reason: why }); continue; }

    const title = titleFromName(f.name);
    if (f.place.kind === "top") {
      const want = normalise(title);
      const hits = docs.filter((d) => normalise(d.title) === want && !mappedItems.has(d.id) && !claimed.has(d.id));
      if (hits.length === 1) {
        const card = hits[0];
        claimed.add(card.id);
        fromDrive.push({ type: "attach", file: f, itemId: card.id, appCopy: !!card.filePath, copyParentId: folderFor(card, owner, tree).parentId });
        continue;
      }
    }
    if (!owner) { skips.push({ name: f.name, reason: "The trip has no owner member to lock it to." }); continue; }
    fromDrive.push({ type: "create", file: f, itemId: cardIdFor(tripId, f.id), title, assigneeIds: lockFor(f.place, owner) });
  }

  // Cards whose Drive file isn't in the folder any more (binned, moved out): deletes never come back to the app,
  // but a file you replace in the app still goes to Drive, as a new file.
  for (const m of mappings) {
    if (!m.itemId || seen.has(m.driveFileId)) continue;
    const item = docById.get(m.itemId);
    if (!item || claimed.has(item.id) || !item.filePath || item.filePath === m.itemFilePath) continue;
    const target = folderFor(item, owner, tree);
    const name = item.fileName ?? item.title;
    toDrive.push({ type: "upload", itemId: item.id, parentId: target.parentId, name: m.origin === "drive" ? withSuffix(name, " (from app)") : name, replaces: m.driveFileId });
  }

  // Cards with a file and no Drive file yet.
  for (const d of docs) {
    if (!d.filePath || mappedItems.has(d.id) || claimed.has(d.id)) continue;
    const target = folderFor(d, owner, tree);
    toDrive.push({ type: "upload", itemId: d.id, parentId: target.parentId, name: d.fileName ?? d.title, replaces: null });
  }

  return { actions: [...fromDrive, ...toDrive], skips };
}
