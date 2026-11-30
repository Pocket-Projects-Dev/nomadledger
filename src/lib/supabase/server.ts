import "server-only";
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "./env";

export async function getServerSupabase() {
  const cookieStore = await cookies();
  return createServerClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // Called from a Server Component: the proxy refreshes cookies instead.
        }
      },
    },
  });
}

type ServerClient = Awaited<ReturnType<typeof getServerSupabase>>;

/** Returns the signed-in user's id after verifying the token, or null. */
export async function requireUserId(supabase: ServerClient): Promise<string | null> {
  const r = await requireUser(supabase);
  return r.ok ? r.userId : null;
}

/**
 * Like requireUserId, but tells "not signed in" (401: the device should ask you to sign in)
 * apart from "couldn't check" (503: the auth service is unreachable, so just retry later).
 */
export async function requireUser(
  supabase: ServerClient,
): Promise<{ ok: true; userId: string } | { ok: false; status: 401 | 503; error: string }> {
  try {
    const { data, error } = await supabase.auth.getClaims();
    if (data?.claims?.sub) return { ok: true, userId: String(data.claims.sub) };
    const retryable = !!error && (error.name === "AuthRetryableFetchError" || (typeof error.status === "number" && error.status >= 500));
    return retryable
      ? { ok: false, status: 503, error: "Sign-in service unreachable. Will retry." }
      : { ok: false, status: 401, error: "Sign in required" };
  } catch {
    return { ok: false, status: 503, error: "Sign-in service unreachable. Will retry." };
  }
}
