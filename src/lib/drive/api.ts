import { MAX_BYTES } from "../plan/fileinfo.ts";

/** Google Drive v3 over plain fetch. Only what sync needs. */
const API = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
export const FOLDER = "application/vnd.google-apps.folder";
export const SHORTCUT = "application/vnd.google-apps.shortcut";
const FIELDS = "id,name,mimeType,md5Checksum,modifiedTime,size,parents,trashed,appProperties,shared";
export const SHEET = "application/vnd.google-apps.spreadsheet";

export type DriveFile = {
  id: string;
  name: string;
  mimeType: string;
  md5Checksum?: string;
  modifiedTime?: string;
  size?: string;
  parents?: string[];
  trashed?: boolean;
  appProperties?: Record<string, string>;
  /** Shared with anyone (Drive sets it; not filled in shared drives). */
  shared?: boolean;
};

/** Google Docs, Sheets, Slides and Drawings come out as PDF. Other Google types can't be exported to PDF. */
export const EXPORTABLE = new Set([
  "application/vnd.google-apps.document",
  "application/vnd.google-apps.spreadsheet",
  "application/vnd.google-apps.presentation",
  "application/vnd.google-apps.drawing",
]);
export const isGoogleFile = (mime: string) => mime.startsWith("application/vnd.google-apps.");

export class DriveError extends Error {
  readonly status: number;
  readonly reason: string | null;
  constructor(message: string, status: number, reason: string | null = null) { super(message); this.status = status; this.reason = reason; }
}
/** Over 4 MB: not an error, a skip. */
export class TooBigError extends Error {}

type Fetch = typeof fetch;
const q = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

async function fail(res: Response, what: string): Promise<never> {
  let reason: string | null = null;
  let msg = "";
  try {
    const j = (await res.json()) as { error?: { message?: string; errors?: Array<{ reason?: string }>; status?: string } };
    reason = j.error?.errors?.[0]?.reason ?? j.error?.status ?? null;
    msg = j.error?.message ?? "";
  } catch { /* not JSON */ }
  if (reason === "accessNotConfigured" || /has not been used|is disabled/i.test(msg)) {
    throw new DriveError("The Google Drive API isn't enabled in your Google Cloud project (APIs & Services → Library → Google Drive API → Enable).", res.status, "accessNotConfigured");
  }
  throw new DriveError(`Drive: ${what} failed (${res.status}${msg ? `: ${msg.slice(0, 160)}` : ""})`, res.status, reason);
}

/** Reads a response body, giving up once it passes the 4 MB limit (no point downloading more). */
async function readCapped(res: Response): Promise<Uint8Array> {
  const len = Number(res.headers.get("content-length") ?? "0");
  if (len > MAX_BYTES) { await res.body?.cancel().catch(() => undefined); throw new TooBigError("Over 4 MB"); }
  if (!res.body) return new Uint8Array(await res.arrayBuffer());
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) { await reader.cancel().catch(() => undefined); throw new TooBigError("Over 4 MB"); }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.byteLength; }
  return out;
}

export type DriveApi = ReturnType<typeof driveApi>;

export function driveApi(accessToken: string, f: Fetch = fetch) {
  const auth = { authorization: `Bearer ${accessToken}` };
  const call = (url: string, init: RequestInit = {}) => f(url, { ...init, headers: { ...auth, ...(init.headers ?? {}) }, cache: "no-store" });

  async function list(query: string): Promise<DriveFile[]> {
    const out: DriveFile[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < 50; page++) {
      const p = new URLSearchParams({ q: query, fields: `nextPageToken,files(${FIELDS})`, pageSize: "200", spaces: "drive" });
      if (pageToken) p.set("pageToken", pageToken);
      const res = await call(`${API}?${p.toString()}`);
      if (!res.ok) await fail(res, "listing a folder");
      const j = (await res.json()) as { files?: DriveFile[]; nextPageToken?: string };
      out.push(...(j.files ?? []));
      pageToken = j.nextPageToken;
      if (!pageToken) break;
    }
    return out;
  }

  return {
    /** Everything directly inside a folder that isn't in the bin. */
    listChildren: (folderId: string) => list(`'${q(folderId)}' in parents and trashed = false`),

    /** Every file (not folder) directly inside any of these folders, in one listing. */
    listIn: (folderIds: string[]) =>
      folderIds.length
        ? list(`(${folderIds.map((id) => `'${q(id)}' in parents`).join(" or ")}) and trashed = false and mimeType != '${FOLDER}'`)
        : Promise.resolve([] as DriveFile[]),

    /** Folders this app made for a trip, found by the tags it put on them (works after a reconnect). */
    findTagged: (props: Record<string, string>) =>
      list([`mimeType = '${FOLDER}'`, "trashed = false", ...Object.entries(props).map(([k, v]) => `appProperties has { key='${q(k)}' and value='${q(v)}' }`)].join(" and ")),

    /** null if it's gone (deleted, or no longer visible to this account). */
    async get(fileId: string): Promise<DriveFile | null> {
      const res = await call(`${API}/${encodeURIComponent(fileId)}?fields=${FIELDS}`);
      if (res.status === 404) return null;
      if (!res.ok) await fail(res, "reading a file");
      return (await res.json()) as DriveFile;
    },

    async createFolder(name: string, parentId: string | null, appProperties: Record<string, string>): Promise<DriveFile> {
      const res = await call(`${API}?fields=${FIELDS}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: name.slice(0, 200), mimeType: FOLDER, parents: parentId ? [parentId] : undefined, appProperties }),
      });
      if (!res.ok) await fail(res, "creating a folder");
      return (await res.json()) as DriveFile;
    },

    async download(fileId: string): Promise<Uint8Array> {
      const res = await call(`${API}/${encodeURIComponent(fileId)}?alt=media`);
      if (!res.ok) await fail(res, "downloading");
      return readCapped(res);
    },

    async exportPdf(fileId: string): Promise<Uint8Array> {
      const res = await call(`${API}/${encodeURIComponent(fileId)}/export?mimeType=application%2Fpdf`);
      if (!res.ok) await fail(res, "turning a Google file into a PDF");
      return readCapped(res);
    },

    /** targetMimeType: what Drive should turn it into (e.g. a CSV into a Google Sheet). */
    async upload(meta: { name: string; mimeType: string; parentId: string; appProperties?: Record<string, string>; targetMimeType?: string }, bytes: Uint8Array): Promise<DriveFile> {
      const boundary = `nl${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
      const head = `--${boundary}\r\ncontent-type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: meta.name.slice(0, 200), mimeType: meta.targetMimeType, parents: [meta.parentId], appProperties: meta.appProperties })}\r\n--${boundary}\r\ncontent-type: ${meta.mimeType}\r\n\r\n`;
      const body = Buffer.concat([Buffer.from(head, "utf8"), Buffer.from(bytes), Buffer.from(`\r\n--${boundary}--`, "utf8")]);
      const res = await call(`${UPLOAD}?uploadType=multipart&fields=${FIELDS}`, { method: "POST", headers: { "content-type": `multipart/related; boundary=${boundary}` }, body });
      if (!res.ok) await fail(res, "uploading");
      return (await res.json()) as DriveFile;
    },

    /** New content for a file this app created (drive.file can't write anyone else's). */
    async updateMedia(fileId: string, bytes: Uint8Array, mimeType: string): Promise<DriveFile> {
      const res = await call(`${UPLOAD}/${encodeURIComponent(fileId)}?uploadType=media&fields=${FIELDS}`, { method: "PATCH", headers: { "content-type": mimeType }, body: Buffer.from(bytes) });
      if (!res.ok) await fail(res, "updating a file");
      return (await res.json()) as DriveFile;
    },

    /** Change the app's tags on a file it made (a null value removes that tag). */
    async setAppProperties(fileId: string, appProperties: Record<string, string | null>): Promise<void> {
      const res = await call(`${API}/${encodeURIComponent(fileId)}?fields=id`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ appProperties }) });
      if (!res.ok) await fail(res, "updating a file's tags");
    },
  };
}

export const fileUrl = (f: Pick<DriveFile, "id" | "mimeType">) =>
  f.mimeType === SHEET ? `https://docs.google.com/spreadsheets/d/${encodeURIComponent(f.id)}/edit` : `https://drive.google.com/file/d/${encodeURIComponent(f.id)}/view`;
export const folderUrl = (id: string) => `https://drive.google.com/drive/folders/${encodeURIComponent(id)}`;
