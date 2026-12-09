"use client";
import { useEffect, useState } from "react";
import { getBrowserSupabase } from "@/lib/supabase/client";
import { useOnline } from "./ui";

/** "Continue with Google" only when Google sign-in is switched on in Supabase (set NEXT_PUBLIC_SUPABASE_GOOGLE_LOGIN=1 in Vercel). */
const GOOGLE_SIGN_IN = process.env.NEXT_PUBLIC_SUPABASE_GOOGLE_LOGIN === "1";

/** Supabase's raw auth errors, said in plain words with what to do next. */
export function friendlyAuthError(message: string): string {
  if (/provider is not enabled|unsupported provider/i.test(message)) return "Google sign-in is switched off. Type your email above and use the sign-in code instead.";
  const wait = message.match(/after (\d+) seconds?/i);
  if (wait) return `Wait ${wait[1]} seconds before asking for another code.`;
  if (/rate limit|too many/i.test(message)) return "Too many codes requested for now. Wait a few minutes, or use the newest code you already have.";
  if (/expired|invalid|otp/i.test(message)) return "That code didn't work or has expired. Use the newest email, or send a new code.";
  if (/fetch|network|failed to fetch/i.test(message)) return "No connection. Signing in needs signal once; after that the app works offline.";
  if (/signups not allowed|not allowed/i.test(message)) return "New sign-ups are turned off for this app.";
  return message;
}

const RESEND_SECONDS = 60;

export function Login({ notice, variant = "page", defaultEmail = "" }: { notice?: string; variant?: "page" | "sheet"; defaultEmail?: string }) {
  const online = useOnline();
  const [email, setEmail] = useState(defaultEmail);
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [error, setError] = useState<string | null>(
    variant === "page" && typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("auth_error") : null,
  );

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const supabase = getBrowserSupabase();

  async function sendCode() {
    if (busy) return;
    setBusy(true); setError(null);
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo: `${window.location.origin}/auth/callback`, shouldCreateUser: true },
    });
    setBusy(false);
    if (error) { setError(friendlyAuthError(error.message)); return; }
    setStep("code");
    setCode("");
    setCooldown(RESEND_SECONDS);
  }

  async function verify() {
    if (busy) return;
    setBusy(true); setError(null);
    const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: "email" });
    setBusy(false);
    if (error) setError(friendlyAuthError(error.message));
  }

  async function google() {
    setError(null);
    const { error } = await supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: `${window.location.origin}/auth/callback` } });
    if (error) setError(friendlyAuthError(error.message));
  }

  const form = (
    <>
      {notice ? <p className="mb-4 rounded-xl border border-line bg-card p-3 text-[14px]">{notice}</p> : null}
      {!online ? (
        <p className="mb-4 rounded-xl border border-line bg-card p-3 text-[14px]">
          You&apos;re offline. Signing in needs a connection once; after that the app works without one.
        </p>
      ) : null}

      {step === "email" ? (
        <form onSubmit={(e) => { e.preventDefault(); void sendCode(); }} className="space-y-3">
          <label className="label" htmlFor="email">Email</label>
          <input id="email" className="field" type="email" autoComplete="email" inputMode="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
          <button className="btn btn-primary w-full" disabled={busy || !online || !/^\S+@\S+\.\S+$/.test(email.trim())}>
            {busy ? "Sending…" : "Email me a sign-in code"}
          </button>
          {variant === "page" && GOOGLE_SIGN_IN ? (
            <button type="button" className="btn btn-quiet w-full" disabled={!online} onClick={() => void google()}>Continue with Google</button>
          ) : null}
        </form>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void verify(); }} className="space-y-3">
          <p className="text-[15px]">We sent a code to <strong>{email}</strong>. Type it here{variant === "page" ? ", or tap the link in the email on this device" : ""}.</p>
          <label className="label" htmlFor="code">Sign-in code</label>
          <input id="code" className="field num text-center text-[22px] tracking-[0.3em]" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={10} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
          <button className="btn btn-primary w-full" disabled={busy || code.length < 6}>{busy ? "Checking…" : "Sign in"}</button>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="btn btn-quiet text-[14px]" disabled={busy || cooldown > 0 || !online} onClick={() => void sendCode()}>
              {cooldown > 0 ? `Resend in ${cooldown}s` : "Send a new code"}
            </button>
            <button type="button" className="btn btn-ghost text-[14px]" onClick={() => { setStep("email"); setCode(""); setError(null); }}>Different email</button>
          </div>
        </form>
      )}
      {error ? <p className="mt-4 text-[14px] text-danger" role="alert">{error}</p> : null}
    </>
  );

  if (variant === "sheet") return <div className="pb-2">{form}</div>;

  return (
    <main className="mx-auto flex min-h-dvh max-w-[420px] flex-col justify-center px-6 py-10">
      <div className="pass mb-8" aria-hidden>
        <div className="pass-main">
          <p className="pass-kicker">Trip money, sorted</p>
          <p className="pass-amount" style={{ fontSize: 28 }}>NomadLedger</p>
        </div>
        <div className="pass-stub">
          <span className="pass-kicker">Works</span>
          <span className="display text-[17px] font-bold">offline</span>
        </div>
      </div>
      {form}
      <p className="mt-8 text-[13px] text-muted">
        On iPhone, add NomadLedger to your Home Screen first and sign in there with the code, so your trips stay on the phone.
      </p>
    </main>
  );
}
