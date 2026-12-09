/** File rules shared by the app, friends' pages and tests. No browser or database code here. */
export const MAX_BYTES = 4 * 1024 * 1024; // Vercel can pass up to ~4.5 MB to friends; stay under it.
export const FILE_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic"] as const;
export type FileType = (typeof FILE_TYPES)[number];
export const ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.heic,application/pdf,image/jpeg,image/png,image/webp,image/heic";

export type FileInfo = { filePath: string; fileName: string; fileType: FileType; fileSize: number };

export function typeOf(file: { name: string; type: string }): FileType | null {
  const t = file.type.toLowerCase();
  if ((FILE_TYPES as readonly string[]).includes(t)) return t as FileType;
  if (t === "image/jpg") return "image/jpeg";
  const ext = file.name.toLowerCase().split(".").pop();
  return ({ pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", heic: "image/heic" } as const)[ext ?? ""] ?? null;
}

/** Letters, digits, dot, dash, underscore; keeps the extension. Storage paths can't take everything. */
export function safeFileName(name: string): string {
  const m = /\.([a-z0-9]{1,5})$/i.exec(name);
  const ext = m ? m[1].toLowerCase() : "";
  const stem = m ? name.slice(0, -m[0].length) : name;
  const base = stem.normalize("NFKD").replace(/[^\w.-]+/g, "-").replace(/\.{2,}/g, "-").replace(/-+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 80) || "file";
  return ext ? `${base}.${ext}` : base;
}

export const sizeText = (n: number | null | undefined) =>
  !n ? "" : n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

/** Matches a file name like "ETA_Harish_K.pdf" to a person on the trip, by first name. */
export function guessPerson<T extends { id: string; displayName: string }>(fileName: string, people: T[]): T | null {
  const words = fileName.toLowerCase().replace(/\.[^.]+$/, "").split(/[^a-z]+/).filter(Boolean);
  const hits = people.filter((p) => {
    const first = p.displayName.toLowerCase().split(/\s+/)[0];
    return first.length >= 3 && words.some((w) => w === first || (first.length >= 5 && w.startsWith(first)));
  });
  return hits.length === 1 ? hits[0] : null;
}

/**
 * The address a file opens at. With the trip link on and your own key, the same address friends
 * use (works in any browser, even outside the installed app); otherwise the signed-in route.
 * ?v= changes when the file does, so an old saved copy is never shown for a new file.
 */
export function fileHref(item: { id: string; version: number; filePath?: string | null }, via: { token: string; memberId: string; key: string } | null, download = false): string {
  const v = encodeURIComponent((item.filePath ?? "").split("/").pop() ?? String(item.version));
  const dl = download ? "&dl=1" : "";
  return via
    ? `/g/${via.token}/file/${item.id}?p=${via.memberId}&k=${via.key}&v=${v}${dl}`
    : `/api/plan/file/${item.id}?v=${v}${dl}`;
}

/** Proof a friend carries in file links: their personal link's key (k) or their sign-in key (s). */
export type GuestAuth = { p: string; k: string } | { p: string; s: string };

/** A friend's page: the trip link's file address, with their own key when they have one. */
export function guestFileHref(token: string, item: { id: string; version: number; filePath?: string | null }, auth: GuestAuth | null, download = false): string {
  const v = encodeURIComponent((item.filePath ?? "").split("/").pop() ?? String(item.version));
  const proof = auth ? `p=${auth.p}&${"k" in auth ? `k=${auth.k}` : `s=${auth.s}`}&` : "";
  return `/g/${token}/file/${item.id}?${proof}v=${v}${download ? "&dl=1" : ""}`;
}
