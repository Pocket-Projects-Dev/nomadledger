import "server-only";

/**
 * Google Cloud Vision (reading text from PDFs and photos) and Translation, with one server-only key:
 * GOOGLE_CLOUD_API_KEY (restricted to those two APIs). Never NEXT_PUBLIC_. The key travels in a
 * header, not the address, so it never lands in a log line. Text that comes back is used in memory
 * by the caller and never stored (translations of stay addresses are the one thing kept).
 *
 * Tests point this at a local mock with GOOGLE_API_TEST_ORIGIN, honoured only for localhost so a
 * stray setting in production can't send the key anywhere else.
 */
const VISION = "https://vision.googleapis.com";
const TRANSLATE = "https://translation.googleapis.com";

function origin(real: string): string {
  const test = process.env.GOOGLE_API_TEST_ORIGIN;
  if (test && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(test)) return test;
  return real;
}

export const googleKey = () => process.env.GOOGLE_CLOUD_API_KEY?.trim() || null;

export class GoogleError extends Error {
  constructor(message: string, readonly status: number, readonly kind: "nokey" | "quota" | "refused" | "down") { super(message); }
}

async function call(base: string, path: string, body: unknown, timeoutMs = 25_000): Promise<Record<string, unknown>> {
  const key = googleKey();
  if (!key) throw new GoogleError("Google isn't set up: add GOOGLE_CLOUD_API_KEY in Vercel.", 503, "nokey");
  let res: Response;
  try {
    res = await fetch(`${origin(base)}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  } catch {
    throw new GoogleError("Couldn't reach Google. Try again.", 502, "down");
  }
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    // Never echo Google's message: it can include the request's details.
    if (res.status === 429) throw new GoogleError("Google's free limit is used up for now. Try again later.", 429, "quota");
    if (res.status === 400 || res.status === 403) throw new GoogleError("Google refused the request. Check the key is allowed for Vision and Translation, and billing is on.", 502, "refused");
    throw new GoogleError("Google had a problem. Try again.", 502, "down");
  }
  return json;
}

type Annotated = { fullTextAnnotation?: { text?: string }; error?: { message?: string }; context?: { pageNumber?: number } };

/** Text of one photo (DOCUMENT_TEXT_DETECTION). */
export async function visionImage(bytes: Uint8Array): Promise<string> {
  const json = await call(VISION, "/v1/images:annotate", {
    requests: [{ image: { content: Buffer.from(bytes).toString("base64") }, features: [{ type: "DOCUMENT_TEXT_DETECTION" }] }],
  });
  const r = (json.responses as Annotated[] | undefined)?.[0];
  return r?.fullTextAnnotation?.text ?? "";
}

export const PDF_PAGE_CAP = 30;
const PER_REQUEST = 5; // files:annotate reads at most 5 pages per request

/** Text of each page of a PDF, in order. Reads 5 pages per call, up to 30 pages. */
export async function visionPdf(bytes: Uint8Array): Promise<{ pages: string[]; totalPages: number }> {
  const content = Buffer.from(bytes).toString("base64");
  const pages: string[] = [];
  let total = PER_REQUEST;
  for (let start = 1; start <= Math.min(total, PDF_PAGE_CAP); start += PER_REQUEST) {
    const want = Array.from({ length: Math.min(PER_REQUEST, Math.min(total, PDF_PAGE_CAP) - start + 1) }, (_, i) => start + i);
    const json = await call(VISION, "/v1/files:annotate", {
      requests: [{ inputConfig: { content, mimeType: "application/pdf" }, features: [{ type: "DOCUMENT_TEXT_DETECTION" }], pages: want }],
    }, 50_000);
    const file = (json.responses as Array<{ responses?: Annotated[]; totalPages?: number }> | undefined)?.[0];
    if (typeof file?.totalPages === "number" && file.totalPages > 0) total = file.totalPages;
    const got = file?.responses ?? [];
    want.forEach((n, i) => {
      const r = got.find((x) => x.context?.pageNumber === n) ?? got[i];
      pages[n - 1] = r?.fullTextAnnotation?.text ?? "";
    });
    if (start === 1 && total <= PER_REQUEST) break;
  }
  return { pages: pages.slice(0, Math.min(total, PDF_PAGE_CAP)), totalPages: total };
}

/** Translates English texts into one language (format text, source en). */
export async function translate(texts: string[], target: string, timeoutMs = 15_000): Promise<string[]> {
  if (!texts.length) return [];
  const json = await call(TRANSLATE, "/language/translate/v2", { q: texts, target, source: "en", format: "text" }, timeoutMs);
  const list = ((json.data as { translations?: Array<{ translatedText?: string }> } | undefined)?.translations ?? []);
  return texts.map((_, i) => list[i]?.translatedText ?? "");
}
