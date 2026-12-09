import { getBrowserSupabase } from "../supabase/client.ts";
import { MAX_BYTES, sizeText, typeOf, safeFileName, type FileInfo, type FileType } from "./fileinfo.ts";
export * from "./fileinfo.ts";

/**
 * Plan documents: PDFs and photos in the private "trip-files" bucket, at <trip>/<item>/<stamp>-<name>.
 * Uploading needs signal. Files are opened through the app's own addresses (see fileHref), which
 * the service worker keeps a copy of, so a file opened once also opens with no signal.
 */
export const BUCKET = "trip-files";

/** Phone photos are often over 4 MB: shrink them (JPEG, long side 2400px) before upload. */
async function shrinkImage(file: Blob): Promise<Blob | null> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    for (const q of [0.85, 0.7, 0.55]) {
      const out = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", q));
      if (out && out.size <= MAX_BYTES) return out;
    }
  } catch { /* the browser can't read this image (e.g. HEIC on Android) */ }
  return null;
}

/** Checks type and size; shrinks big photos. Returns the blob to upload or a reason it can't be. */
export async function prepareFile(file: File): Promise<{ ok: true; blob: Blob; name: string; type: FileType } | { ok: false; error: string }> {
  const type = typeOf(file);
  if (!type) return { ok: false, error: `${file.name}: only PDFs and photos (JPG, PNG, WebP, HEIC).` };
  if (file.size <= MAX_BYTES) return { ok: true, blob: file, name: file.name, type };
  if (type === "application/pdf") return { ok: false, error: `${file.name} is ${sizeText(file.size)}. PDFs can be up to 4 MB: compress it (e.g. ilovepdf.com) or add it as a link instead.` };
  const small = await shrinkImage(file);
  if (!small) return { ok: false, error: `${file.name} is ${sizeText(file.size)} and couldn't be shrunk. Photos can be up to 4 MB.` };
  return { ok: true, blob: small, name: file.name.replace(/\.[^.]+$/, "") + ".jpg", type: "image/jpeg" };
}

/** Uploads a prepared file for a plan item. Needs signal. */
export async function uploadPlanFile(tripId: string, itemId: string, prepared: { blob: Blob; name: string; type: FileType }): Promise<FileInfo> {
  const path = `${tripId}/${itemId}/${Date.now().toString(36)}-${safeFileName(prepared.name)}`;
  // Raw bytes (not a Blob, which goes as a multipart form): the type travels in a plain header.
  const bytes = await prepared.blob.arrayBuffer();
  const { error } = await getBrowserSupabase().storage.from(BUCKET).upload(path, bytes, { contentType: prepared.type, upsert: false, cacheControl: "3600" });
  if (error) throw new Error(/row-level|security|unauthor|bucket not found/i.test(error.message) ? "Upload refused. Is migration 011 run in Supabase?" : `Upload failed: ${error.message}`);
  return { filePath: path, fileName: prepared.name.slice(0, 200), fileType: prepared.type, fileSize: prepared.blob.size };
}

/** Removes a replaced or removed file from storage. Best effort: offline, it just stays there. */
export async function forgetPlanFile(path: string): Promise<void> {
  try { await getBrowserSupabase().storage.from(BUCKET).remove([path]); } catch { /* harmless */ }
}
