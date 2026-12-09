"use client";
import { useEffect, useRef, useState } from "react";
import { ChevronLeft, LogOut } from "lucide-react";
import { dobLabel, parseDob, typeDob } from "@/lib/share/dob";

type Person = { id: string; name: string };

const timeText = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

/**
 * "Who are you?" on the trip link: tap your name, type your date of birth once, and this phone opens
 * your own page from then on (what you owe, your packing, your documents). The date is checked on the
 * server and never kept on the phone.
 */
export function GuestSignIn({ token, people, ask, ownerFirst }: { token: string; people: Person[]; ask: string | null; ownerFirst: string }) {
  const [picked, setPicked] = useState<string | null>(ask);
  const [dob, setDob] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const person = people.find((x) => x.id === picked) ?? null;
  const first = person?.name.split(/\s+/)[0] ?? "";
  const iso = parseDob(dob);

  useEffect(() => { if (picked) input.current?.focus(); }, [picked]);

  function pick(id: string | null) {
    setPicked(id); setDob(""); setError(null);
  }

  async function submit() {
    if (!person || !iso || busy) return;
    if (!navigator.onLine) { setError("No signal. Signing in needs signal once; after that your page opens without it."); return; }
    setBusy(true); setError(null);
    try {
      const res = await fetch(`/g/${token}/signin`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ memberId: person.id, dob: iso }) });
      const j = (await res.json().catch(() => null)) as { ok?: boolean; code?: string; error?: string; left?: number; until?: string | null; permanent?: boolean } | null;
      if (res.ok && j?.ok) {
        // Their own page, from the server, signed in. Replace so Back doesn't return to this form.
        window.location.replace(`/g/${token}`);
        return;
      }
      const code = j?.code;
      setError(
        code === "wrong" ? (j?.permanent ? `That's not it, and that was the last try. Ask ${ownerFirst} to unlock your sign-in.`
          : j?.until ? `That's not the date ${ownerFirst} saved for you. Wait until ${timeText(j.until)} to try again (${j.left} ${j.left === 1 ? "try" : "tries"} left).`
          : `That's not the date ${ownerFirst} saved for you. Check the day and month (${j?.left} ${j?.left === 1 ? "try" : "tries"} left).`)
        : code === "locked" ? (j?.permanent ? `Locked after too many wrong tries. Ask ${ownerFirst} to unlock it in the app.` : `Too many wrong tries. Try again at ${timeText(j!.until!)}, or ask ${ownerFirst}.`)
        : code === "no_dob" ? `${ownerFirst} hasn't added your date of birth yet. Ask ${ownerFirst} to add it.`
        : code === "reset" ? `${ownerFirst} needs to add your date of birth again. Ask ${ownerFirst} to.`
        : j?.error ?? "Couldn't sign you in. Try again in a minute.",
      );
    } catch {
      setError("No signal. Signing in needs signal once; after that your page opens without it.");
    }
    setBusy(false);
  }

  if (!person) {
    return (
      <section className="card mb-6 p-4" aria-label="Sign in">
        <h2 className="display text-[20px] font-bold">Who are you?</h2>
        <p className="mt-1 text-[14px] text-muted">Tap your name, then type your date of birth. This phone remembers you after that: your share, your packing and your own documents.</p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          {people.map((x) => (
            <button key={x.id} type="button" className="btn btn-quiet min-h-[48px] justify-start truncate px-3 text-left" onClick={() => pick(x.id)}>{x.name}</button>
          ))}
        </div>
      </section>
    );
  }

  return (
    <section className="card mb-6 p-4" aria-label={`Sign in as ${person.name}`}>
      <button type="button" className="-ml-1 mb-1 inline-flex min-h-[40px] items-center gap-1 text-[14px] font-semibold text-brand" onClick={() => pick(null)}>
        <ChevronLeft size={16} /> Not {first}? Pick your name
      </button>
      <h2 className="display text-[20px] font-bold">Hi {first}</h2>
      <form className="mt-2" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <label className="label" htmlFor="dob">Your date of birth (day / month / year)</label>
        <input id="dob" ref={input} className="field num text-[20px] tracking-wide" inputMode="numeric" autoComplete="bday" placeholder="DD/MM/YYYY"
          value={dob} maxLength={10} enterKeyHint="go" aria-describedby="dob-help"
          onChange={(e) => {
            const v = e.target.value;
            // iPhone can fill a birthday from contacts as 1998-03-12: take it as a whole date.
            const whole = /[a-z]|^\d{4}-/i.test(v) ? parseDob(v) : null;
            setDob(whole ? `${whole.slice(8)}/${whole.slice(5, 7)}/${whole.slice(0, 4)}` : typeDob(v));
            setError(null);
          }} />
        <p id="dob-help" className="mt-1 min-h-[20px] text-[13px] text-muted" aria-live="polite">
          {iso ? dobLabel(iso) : dob.replace(/\D/g, "").length === 8 ? "That date doesn't exist. Check it." : "Only used to check it's you. Not kept on this phone."}
        </p>
        <button className="btn btn-primary mt-2 w-full" disabled={!iso || busy}>{busy ? "Checking…" : "Open my page"}</button>
      </form>
      {error ? <p className="mt-3 rounded-lg bg-sunken p-3 text-[14px] text-owe" role="alert">{error}</p> : null}
    </section>
  );
}

/** "Not you? Sign out": forgets the person on this phone and removes their saved page and files. */
export function GuestSignOut({ token, first }: { token: string; first: string }) {
  const [busy, setBusy] = useState(false);
  async function out() {
    setBusy(true);
    document.cookie = `nl_me_${token}=; Path=/g/${token}; Max-Age=0; SameSite=Lax`;
    try {
      if ("caches" in window) {
        const c = await caches.open("nl-guest");
        const keys = await c.keys();
        await Promise.all(keys.filter((r) => new URL(r.url).pathname.startsWith(`/g/${token}`)).map((r) => c.delete(r)));
      }
    } catch { /* nothing saved */ }
    window.location.replace(`/g/${token}?switch=1`);
  }
  return (
    <button type="button" className="inline-flex min-h-[40px] items-center gap-1.5 text-[14px] text-muted" disabled={busy} onClick={() => void out()}>
      Not {first}? <span className="inline-flex items-center gap-1 font-semibold text-brand"><LogOut size={14} /> Sign out</span>
    </button>
  );
}
