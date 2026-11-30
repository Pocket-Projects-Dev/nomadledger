"use client";
import { useState } from "react";
import { getBrowserSupabase } from "@/lib/supabase/client";
import { useOnline } from "./ui";

export function Login({ notice }: { notice?: string }) {
  const online = useOnline();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(
    typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("auth_error") : null,
  );

  const supabase = getBrowserSupabase();

  async function sendCode() {
    setBusy(true); setError(null);
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: { emailRedirectTo: `${window.location.origin}/auth/callback`, shouldCreateUser: true },
    });
    setBusy(false);
    if (error) setError(error.message);
    else setStep("code");
  }

  async function verify() {
    setBusy(true); setError(null);
    const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: "email" });
    setBusy(false);
    if (error) setError(error.message);
  }

  async function google() {
    setError(null);
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/auth/callback` },
    });
    if (error) setError(error.message);
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-[420px] flex-col justify-center px-6 py-10">
      <div className="pass mb-8" aria-hidden>
        <div className="pass-main">
          <p className="pass-kicker">Trip money, sorted</p>
          <p className="pass-amount">NomadLedger</p>
        </div>
        <div className="pass-stub">
          <span className="pass-kicker">Works</span>
          <span className="display text-[17px] font-bold">offline</span>
        </div>
      </div>

      {notice ? <p className="mb-4 rounded-xl border border-line bg-card p-3 text-[14px]">{notice}</p> : null}
      {!online ? (
        <p className="mb-4 rounded-xl border border-line bg-card p-3 text-[14px]">
          You&apos;re offline. Signing in needs a connection once; after that the app works without one.
        </p>
      ) : null}

      {step === "email" ? (
        <form onSubmit={(e) => { e.preventDefault(); void sendCode(); }} className="space-y-3">
          <label className="label" htmlFor="email">Email</label>
          <input id="email" className="field" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
          <button className="btn btn-primary w-full" disabled={busy || !online || !email.includes("@")}>
            {busy ? "Sending…" : "Email me a sign-in code"}
          </button>
          <button type="button" className="btn btn-quiet w-full" disabled={!online} onClick={() => void google()}>
            Continue with Google
          </button>
        </form>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); void verify(); }} className="space-y-3">
          <p className="text-[15px]">We sent a code to <strong>{email}</strong>. Type it here, or tap the link in the email on this device.</p>
          <label className="label" htmlFor="code">Sign-in code</label>
          <input id="code" className="field num text-center text-[22px] tracking-[0.3em]" inputMode="numeric" autoComplete="one-time-code" maxLength={10} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
          <button className="btn btn-primary w-full" disabled={busy || code.length < 6}>{busy ? "Checking…" : "Sign in"}</button>
          <button type="button" className="btn btn-ghost w-full" onClick={() => { setStep("email"); setCode(""); }}>Use a different email</button>
        </form>
      )}
      {error ? <p className="mt-4 text-[14px] text-danger" role="alert">{error}</p> : null}
      <p className="mt-8 text-[13px] text-muted">
        On iPhone, add NomadLedger to your Home Screen first and sign in there with the code, so your trips stay on the phone.
      </p>
    </main>
  );
}
