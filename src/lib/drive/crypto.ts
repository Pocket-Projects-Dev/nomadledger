import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Secrets for Drive sync, all derived from SUPABASE_SECRET_KEY (already in Vercel, server-only):
 *  - the Google refresh token is stored encrypted with AES-256-GCM, key = HKDF(secret, "nl-drive-token");
 *  - the OAuth "state" is signed with an HMAC, key = HKDF(secret, "nl-drive-state").
 * A database leak alone doesn't give anyone the token. Rotating the Supabase secret key means
 * reconnecting Drive once (the stored token can't be read any more; the app shows "Reconnect").
 */
let secretSource: () => string = () => process.env.SUPABASE_SECRET_KEY || "";
/** Tests only. */
export const setDriveSecretForTests = (s: string) => { secretSource = () => s; };

function derive(info: string): Buffer {
  const s = secretSource();
  if (!s) throw new Error("SUPABASE_SECRET_KEY isn't set");
  return Buffer.from(hkdfSync("sha256", Buffer.from(s, "utf8"), Buffer.alloc(0), info, 32));
}

const b64 = (b: Buffer) => b.toString("base64url");

/** "v1.<iv>.<tag>.<ciphertext>", all base64url. A new random IV every time. */
export function encryptToken(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", derive("nl-drive-token"), iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", b64(iv), b64(c.getAuthTag()), b64(ct)].join(".");
}

/** Throws if the value was tampered with or encrypted under a different secret. */
export function decryptToken(enc: string): string {
  const [v, iv, tag, ct] = enc.split(".");
  if (v !== "v1" || !iv || !tag || !ct) throw new Error("Unknown token format");
  const d = createDecipheriv("aes-256-gcm", derive("nl-drive-token"), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8");
}

export function sign(payload: string): string {
  return createHmac("sha256", derive("nl-drive-state")).update(payload).digest("base64url");
}

export function signatureMatches(payload: string, sig: string): boolean {
  const want = Buffer.from(sign(payload));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}
