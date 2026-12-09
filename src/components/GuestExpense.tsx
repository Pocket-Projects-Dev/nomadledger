"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Plus, ScanLine } from "lucide-react";
import { formatMoney, parseAmount } from "@/lib/money/money";
import { prepareFile } from "@/lib/plan/files";
import { amountInputText } from "@/lib/scan/receipt";
import type { GuestAuth } from "@/lib/plan/fileinfo";
import { CATEGORIES } from "./categories";

/**
 * "Add an expense" on a signed-in friend's page (F1). It's a request: the trip owner reviews it and
 * adds it, and only then do balances change. With no signal it waits on the phone (localStorage) and
 * is sent when there's signal again; each one carries its own id, so a resend can't duplicate.
 */
type Person = { id: string; name: string };
export type MyRequest = { id: string; title: string; amount_minor: string; currency: string; local_date: string; status: "pending" | "approved" | "rejected"; created_at: string };
type Queued = { id: string; amount: string; currency: string; title: string; category: string; localDate: string; payerId: string; splitIds: string[]; note: string };

const qKey = (token: string, me: string) => `nl_expq_${token}_${me}`;
const readQ = (k: string): Queued[] => { try { const v = JSON.parse(localStorage.getItem(k) ?? "[]"); return Array.isArray(v) ? v.slice(0, 60) : []; } catch { return []; } };
const writeQ = (k: string, q: Queued[]) => { try { if (q.length) localStorage.setItem(k, JSON.stringify(q)); else localStorage.removeItem(k); } catch { /* full */ } };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const day = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" });

export function GuestExpense({ token, meId, auth, people, currencies, ownerFirst, mine }: {
  token: string; meId: string; auth: GuestAuth | null; people: Person[]; currencies: string[]; ownerFirst: string; mine: MyRequest[];
}) {
  const key = qKey(token, meId);
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState(currencies[0] ?? "INR");
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("food");
  const [date, setDate] = useState("");
  const [payer, setPayer] = useState(meId);
  const [everyone, setEveryone] = useState(true);
  const [split, setSplit] = useState<string[]>([]);
  const [note, setNote] = useState("");
  const [queue, setQueue] = useState<Queued[]>([]);
  const [sent, setSent] = useState<Queued[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const scanRef = useRef<HTMLInputElement>(null);
  const flushing = useRef(false);
  const proof = auth ? ("k" in auth ? { k: auth.k } : { s: auth.s }) : {};

  useEffect(() => {
    setDate(today());
    try { const last = localStorage.getItem(`nl_expcur_${token}`); if (last && currencies.includes(last)) setCurrency(last); } catch { /* none */ }
    setQueue(readQ(key));
  }, [key, token, currencies]);

  async function flush() {
    if (flushing.current || !navigator.onLine) return;
    flushing.current = true;
    for (;;) {
      const next = readQ(key)[0];
      if (!next) break;
      let r: Response | null = null;
      try {
        r = await fetch(`/g/${token}/expense`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...next, memberId: meId, ...proof }) });
      } catch { r = null; }
      if (!r || r.status >= 500) break; // no signal or server trouble: try later
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string; code?: string };
      if (j.code === "signin") { setMsg(j.error ?? "Sign in again."); break; }
      const rest = readQ(key).filter((x) => x.id !== next.id);
      writeQ(key, rest);
      setQueue(rest);
      if (j.ok) { setSent((s) => [...s, next]); window.dispatchEvent(new Event("nl:guest-sent")); }
      else setMsg(`"${next.title}" wasn't sent: ${j.error ?? "something was wrong with it."}`);
    }
    flushing.current = false;
  }
  useEffect(() => {
    void flush();
    const again = () => void flush();
    window.addEventListener("online", again);
    const id = setInterval(again, 20_000);
    return () => { window.removeEventListener("online", again); clearInterval(id); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sent ones show until the page's own list has them.
  const shownSent = sent.filter((x) => !mine.some((m) => m.id === x.id));
  const minor = parseAmount(amount || "", currency);
  const ok = minor !== null && minor > 0n && title.trim().length > 0 && !!date && (everyone || split.length > 0);

  function submit() {
    if (!ok) return;
    const item: Queued = {
      id: crypto.randomUUID(), amount: amount.replace(/,/g, ""), currency, title: title.trim().slice(0, 80), category, localDate: date,
      payerId: payer, splitIds: everyone ? [] : split, note: note.trim().slice(0, 300),
    };
    const q = [...readQ(key), item];
    writeQ(key, q); setQueue(q);
    try { localStorage.setItem(`nl_expcur_${token}`, currency); } catch { /* full */ }
    setAmount(""); setTitle(""); setNote(""); setEveryone(true); setSplit([]); setPayer(meId); setMsg(null); setOpen(false);
    void flush();
  }

  async function scan(f: File | undefined) {
    if (!f) return;
    if (!navigator.onLine) { setMsg("Scanning needs signal. Type it in for now."); return; }
    setScanning(true); setMsg(null);
    try {
      const prep = await prepareFile(f);
      if (!prep.ok || prep.type === "application/pdf") { setMsg(prep.ok ? "Use a photo or screenshot." : prep.error); return; }
      const body = new FormData();
      body.set("file", new File([prep.blob], prep.name, { type: prep.type }));
      body.set("currency", currency);
      const q = new URLSearchParams({ p: meId, ...(auth ? ("k" in auth ? { k: auth.k } : { s: auth.s }) : {}) });
      const r = await fetch(`/g/${token}/scan?${q}`, { method: "POST", body });
      const j = (await r.json().catch(() => ({}))) as { guess?: { amount: string | null; currency: string; title: string | null; date: string | null } | null; error?: string };
      const g = j.guess;
      if (!r.ok || !g) { setMsg(j.error ?? "Couldn't read that. Type it in."); return; }
      if (g.amount) setAmount(amountInputText(g.amount));
      if (g.currency && currencies.includes(g.currency)) setCurrency(g.currency);
      if (g.title) setTitle(g.title.slice(0, 80));
      if (g.date && g.date <= today()) setDate(g.date);
      setMsg(g.amount ? "Filled in from the photo. Check it, then send." : "Couldn't find an amount. Type it in.");
    } catch { setMsg("Couldn't reach the server. Try again."); } finally { setScanning(false); }
  }

  const list = useMemo(() => [
    ...queue.map((x) => ({ id: x.id, title: x.title, money: `${x.currency} ${x.amount}`, date: x.localDate, label: "Saved on this phone, sends when you have signal" })),
    ...shownSent.map((x) => ({ id: x.id, title: x.title, money: `${x.currency} ${x.amount}`, date: x.localDate, label: `Waiting for ${ownerFirst}` })),
    ...mine.map((x) => ({
      id: x.id, title: x.title, money: formatMoney(BigInt(x.amount_minor), x.currency), date: x.local_date,
      label: x.status === "pending" ? `Waiting for ${ownerFirst}` : x.status === "approved" ? "Added ✓" : "Not added",
    })),
  ], [queue, shownSent, mine, ownerFirst]);

  const toggle = (id: string) => setSplit((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  return (
    <section className="card mb-5 p-4" aria-label="Add an expense">
      <div className="flex items-center justify-between gap-3">
        <p className="display text-[17px] font-bold">Paid for something?</p>
        {!open ? <button className="btn btn-quiet min-h-[40px] shrink-0 px-4" onClick={() => setOpen(true)}><Plus size={16} /> Add an expense</button> : null}
      </div>
      <p className="mt-1 text-[13px] text-muted">{ownerFirst} checks it and adds it to the trip. Balances change once it&apos;s added.</p>
      {msg ? <p className="mt-2 rounded-lg bg-sunken p-2 text-[13px]" role="status">{msg}</p> : null}
      {open ? (
        <form className="mt-3 space-y-3" onSubmit={(e) => { e.preventDefault(); submit(); }}>
          <input ref={scanRef} type="file" accept="image/*" hidden onChange={(e) => { void scan(e.target.files?.[0]); e.target.value = ""; }} />
          <button type="button" className="btn btn-quiet w-full" disabled={scanning} onClick={() => scanRef.current?.click()}><ScanLine size={16} /> {scanning ? "Reading…" : "Scan receipt or UPI screenshot"}</button>
          <div className="flex gap-2">
            <select className="field shrink-0" style={{ width: 96 }} value={currency} onChange={(e) => setCurrency(e.target.value)} aria-label="Currency">
              {currencies.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            <input className="field num min-w-0 flex-1" inputMode="decimal" placeholder="Amount" aria-label="Amount" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.,]/g, ""))} />
          </div>
          <input className="field" placeholder="What for? (e.g. Dinner at Petti Petti)" aria-label="What for" maxLength={80} value={title} onChange={(e) => setTitle(e.target.value)} />
          <div className="grid grid-cols-2 gap-2">
            <select className="field" aria-label="Kind" value={category} onChange={(e) => setCategory(e.target.value)}>
              {CATEGORIES.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
            <input className="field" type="date" aria-label="Day" value={date} max={today()} onChange={(e) => setDate(e.target.value)} />
          </div>
          <label className="label" htmlFor="gx-payer">Who paid</label>
          <select id="gx-payer" className="field" value={payer} onChange={(e) => setPayer(e.target.value)}>
            {people.map((p) => <option key={p.id} value={p.id}>{p.id === meId ? `Me (${p.name})` : p.name}</option>)}
          </select>
          <fieldset>
            <legend className="label">Split</legend>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className="chip justify-center" aria-pressed={everyone} onClick={() => setEveryone(true)}>Everyone</button>
              <button type="button" className="chip justify-center" aria-pressed={!everyone} onClick={() => setEveryone(false)}>Choose people</button>
            </div>
            {!everyone ? (
              <div className="mt-2 flex flex-wrap gap-2">
                {people.map((p) => <button key={p.id} type="button" className="chip" aria-pressed={split.includes(p.id)} onClick={() => toggle(p.id)}>{p.id === meId ? "Me" : p.name.split(/\s+/)[0]}</button>)}
              </div>
            ) : null}
          </fieldset>
          <input className="field" placeholder="Note for the owner (optional)" aria-label="Note" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="btn btn-quiet" onClick={() => setOpen(false)}>Cancel</button>
            <button className="btn btn-primary" disabled={!ok}>Send to {ownerFirst}</button>
          </div>
        </form>
      ) : null}
      {list.length ? (
        <ul className="mt-3 divide-y divide-[var(--border)] border-t border-line" aria-label="Your expenses sent">
          {list.map((x) => (
            <li key={x.id} className="flex justify-between gap-3 py-2 text-[14px]">
              <span className="min-w-0"><span className="block truncate font-semibold">{x.title}</span><span className="text-[12px] text-muted">{day(x.date)} · {x.label}</span></span>
              <span className="num shrink-0 font-semibold">{x.money}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
