"use client";
/**
 * v14 pieces shared by the owner's app and friends' pages: 👍 votes on ideas, the "Show the driver"
 * card, the daily spend check-in and the trip recap picture.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Car, Navigation, Phone, Share2, ThumbsUp, X } from "lucide-react";
import { addressForTranslation, hostPhone, prettyPhone, stayAddress, stayMapsHref, type DriverLangs } from "@/lib/plan/driver";
import { applyVote, cleanVotes, votersLabel, type Votes } from "@/lib/plan/votes";
import { daysFromJson, localNow, pickCheckin, type DaySummary, type DaySummaryJson } from "@/lib/checkin";
import { recapFromJson, type Recap, type RecapJson } from "@/lib/recap";
import { formatMoney } from "@/lib/money/money";
import { saveBlob } from "@/lib/share/device";
import { categoryOf } from "./categories";
import { Sheet, toast } from "./ui";
// Same look as PlanBits' chip (kept here so the two files don't import each other).
const chip = "btn btn-quiet min-h-0 gap-1.5 bg-card px-3 py-1.5 text-[13px]";

const short = (v: bigint, cur: string) => formatMoney(v, cur).replace(/\.00$/, "");

/* ---------------------------------------------------------------- votes */

/** A 👍 with its count; who voted underneath. */
export function VoteButton({ title, voters, mine, nameOf, onToggle, disabled }: {
  title: string; voters: string[]; mine: boolean; nameOf: (id: string) => string; onToggle?: () => void; disabled?: boolean;
}) {
  const label = voters.length ? votersLabel(voters, nameOf) : null;
  return (
    <span className="flex shrink-0 flex-col items-end">
      <button type="button" className={`vote ${mine ? "is-on" : ""}`} aria-pressed={mine} disabled={disabled || !onToggle}
        aria-label={`${mine ? "Take back your vote for" : "Vote for"} ${title}. ${voters.length} ${voters.length === 1 ? "vote" : "votes"}`}
        onClick={onToggle}>
        <ThumbsUp size={14} /> <span className="num">{voters.length}</span>
      </button>
      {label ? <span className="mt-0.5 max-w-[150px] truncate text-right text-[11px] text-muted" title={label}>{label}</span> : null}
    </span>
  );
}

/**
 * The owner's votes: read from the server (votes aren't in the phone's database), kept in
 * localStorage so they show with no signal, refreshed every 30 s while Plan is open and online.
 */
export function useOwnerVotes(tripId: string, meId: string | null, online: boolean) {
  const key = `nl_votes_${tripId}`;
  const [votes, setVotes] = useState<Votes>({});
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    try { setVotes(cleanVotes(JSON.parse(localStorage.getItem(key) ?? "{}"))); } catch { /* nothing saved */ }
  }, [key]);
  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/votes?trip=${tripId}`, { cache: "no-store" });
      const j = (await r.json().catch(() => ({}))) as { votes?: unknown; error?: string };
      if (!r.ok) { setProblem(r.status === 404 ? null : j.error ?? null); return; }
      const v = cleanVotes(j.votes);
      setVotes(v); setProblem(null);
      try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* full */ }
    } catch { /* no signal */ }
  }, [tripId, key]);
  useEffect(() => {
    if (!online) return;
    void load();
    const id = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 30_000);
    return () => clearInterval(id);
  }, [online, load]);
  const toggle = async (itemId: string) => {
    if (!meId) return;
    const on = !(votes[itemId] ?? []).includes(meId);
    if (!online) { toast("Voting needs signal."); return; }
    setVotes((v) => applyVote(v, itemId, meId, on));
    try {
      const r = await fetch("/api/votes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ trip: tripId, item: itemId, vote: on }) });
      const j = (await r.json().catch(() => ({}))) as { votes?: string[]; error?: string };
      if (!r.ok) { toast(j.error ?? "Couldn't save your vote."); void load(); return; }
      setVotes((v) => { const next = { ...v, [itemId]: j.votes ?? [] }; try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* full */ } return next; });
    } catch { toast("Couldn't save your vote. Check your signal."); void load(); }
  };
  return { votes, toggle, problem };
}

/* ---------------------------------------------------------------- driver card */

const TR_KEY = "nl_tr_v1";
function cachedLangs(addr: string): DriverLangs | null {
  try { return (JSON.parse(localStorage.getItem(TR_KEY) ?? "{}") as Record<string, DriverLangs>)[addr] ?? null; } catch { return null; }
}
function cacheLangs(addr: string, l: DriverLangs) {
  try {
    const all = JSON.parse(localStorage.getItem(TR_KEY) ?? "{}") as Record<string, DriverLangs>;
    all[addr] = l;
    localStorage.setItem(TR_KEY, JSON.stringify(all));
  } catch { /* full or blocked */ }
}

/**
 * "Show the driver": full screen, the address big in Sinhala, then Tamil and English, with Call host
 * and Google Maps. Friends' pages pass the translations in (rendered on the server, so the offline
 * copy has them); the owner's app asks /api/translate once and keeps the answer on the phone.
 */
export function DriverChip({ stay, langs, translateUrl }: {
  stay: { title: string; note: string | null; lat?: number | null; lng?: number | null; url?: string | null };
  langs?: DriverLangs | null; translateUrl?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const address = stayAddress(stay.note);
  if (!address && !hostPhone(stay.note)) return null;
  return (
    <>
      <button type="button" className={chip} onClick={() => setOpen(true)} aria-label={`Show the driver the address of ${stay.title}`}><Car size={14} /> Show driver</button>
      {open ? <DriverCard stay={stay} address={address} langs={langs ?? null} translateUrl={translateUrl ?? null} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function DriverCard({ stay, address, langs: given, translateUrl, onClose }: {
  stay: { title: string; note: string | null; lat?: number | null; lng?: number | null; url?: string | null };
  address: string | null; langs: DriverLangs | null; translateUrl: string | null; onClose: () => void;
}) {
  const clean = addressForTranslation(address);
  const [langs, setLangs] = useState<DriverLangs | null>(given);
  const [loading, setLoading] = useState(false);
  const phone = hostPhone(stay.note);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [onClose]);

  useEffect(() => {
    if (given?.si || !clean || !translateUrl) return;
    const cached = cachedLangs(clean);
    if (cached?.si) { setLangs(cached); return; }
    if (!navigator.onLine) return;
    setLoading(true);
    void fetch(translateUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ texts: [clean] }) })
      .then((r) => r.json())
      .then((j: { translations?: Record<string, DriverLangs> }) => {
        const l = j.translations?.[clean];
        if (l && (l.si || l.ta)) { setLangs(l); cacheLangs(clean, l); }
      })
      .catch(() => undefined)
      .finally(() => setLoading(false));
  }, [given, clean, translateUrl]);

  return (
    <div className="driver" role="dialog" aria-modal="true" aria-label={`Address of ${stay.title} for the driver`}>
      <div className="flex items-start justify-between gap-3">
        <p className="text-[15px] font-semibold opacity-80">{stay.title}</p>
        <button ref={closeRef} type="button" className="grid size-11 shrink-0 place-items-center rounded-full bg-white/15" onClick={onClose} aria-label="Close"><X size={22} /></button>
      </div>
      <div className="mt-4 flex-1 space-y-5 overflow-y-auto">
        {langs?.si ? <p lang="si" className="text-[34px] font-bold leading-snug">{langs.si}</p> : null}
        {langs?.ta ? <p lang="ta" className="text-[24px] font-semibold leading-snug">{langs.ta}</p> : null}
        {address ? <p lang="en" className={langs?.si ? "text-[20px] font-semibold" : "text-[30px] font-bold leading-snug"}>{address}</p> : null}
        {loading ? <p className="text-[14px] opacity-70">Getting Sinhala and Tamil…</p> : null}
        {langs?.si || langs?.ta ? <p className="text-[12px] opacity-70">Machine translated. If the driver looks unsure, call the host.</p> : null}
      </div>
      <div className="mt-4 grid gap-2">
        {phone ? <a className="driver-btn" href={`tel:${phone}`}><Phone size={18} /> Call host · {prettyPhone(phone)}</a> : null}
        <a className="driver-btn driver-btn-quiet" href={stayMapsHref(stay, address)} target="_blank" rel="noreferrer"><Navigation size={18} /> Open in Google Maps</a>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- daily check-in */

/** "Today: ₹14,200 · 40% food · biggest: Dinner ₹4,800", after 6 pm (yesterday's before noon). */
export function CheckinCard({ days, currency }: { days: Map<string, DaySummary>; currency: string }) {
  const [now, setNow] = useState<{ date: string; hour: number } | null>(null);
  useEffect(() => {
    setNow(localNow());
    const id = setInterval(() => setNow(localNow()), 60_000);
    return () => clearInterval(id);
  }, []);
  const c = now ? pickCheckin(days, now.date, now.hour) : null;
  if (!c) return null;
  return (
    <section className="checkin mb-3" aria-label={c.which === "today" ? "Today's spending" : "Yesterday's spending"}>
      <p className="text-[13px] font-semibold uppercase tracking-wide text-muted">{c.which === "today" ? "Today" : "Yesterday"}</p>
      <p className="mt-0.5 text-[15px]">
        <strong className="num text-[20px]">{short(c.total, currency)}</strong>
        {c.top ? <> · {c.top.pct}% {categoryOf(c.top.category).label.toLowerCase()}</> : null}
        {c.biggest && c.count > 1 ? <> · biggest: {c.biggest.title} <span className="num">{short(c.biggest.amount, currency)}</span></> : null}
      </p>
    </section>
  );
}

/* ---------------------------------------------------------------- recap */

const W = 1080, H = 1350;
export function recapLines(r: Recap, currency: string): Array<[string, string]> {
  const lines: Array<[string, string]> = [];
  lines.push(["Each, on average", short(r.perPerson, currency)]);
  if (r.topCategory) lines.push(["Most went on", `${categoryOf(r.topCategory.category).label} · ${r.topCategory.pct}%`]);
  if (r.biggest) lines.push(["Biggest expense", `${r.biggest.title.slice(0, 22)} · ${short(r.biggest.amount, currency)}`]);
  if (r.topPayer) lines.push(["Paid the most", `${r.topPayer.name.split(/\s+/)[0]} · ${short(r.topPayer.amount, currency)}`]);
  if (r.places.total) lines.push(["Places ticked off", `${r.places.done} of ${r.places.total}`]);
  if (r.packing.total) lines.push(["Packing done", `${r.packing.done} of ${r.packing.total}`]);
  return lines;
}

function drawRecap(ctx: CanvasRenderingContext2D, r: Recap, tripName: string, currency: string) {
  const font = (w: number, s: number) => `${w} ${s}px ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  ctx.fillStyle = "#132a4a"; ctx.fillRect(0, 0, W, H);
  const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, "rgba(251,191,36,0.30)"); g.addColorStop(1, "rgba(19,42,74,0)");
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#fde68a"; ctx.font = font(600, 34); ctx.fillText("TRIP RECAP", 80, 120);
  ctx.fillStyle = "#ffffff"; ctx.font = font(800, 72);
  ctx.fillText(tripName.length > 22 ? `${tripName.slice(0, 21)}…` : tripName, 80, 210);
  ctx.font = font(500, 34); ctx.fillStyle = "#fef3c7";
  ctx.fillText(`${r.days} ${r.days === 1 ? "day" : "days"} · ${r.people} people · ${r.count} expenses`, 80, 265);
  ctx.fillStyle = "#ffffff"; ctx.font = font(800, 116); ctx.fillText(short(r.total, currency), 80, 430);
  ctx.font = font(500, 36); ctx.fillStyle = "#fef3c7"; ctx.fillText(`spent together · ${short(r.perDay, currency)} a day`, 80, 485);
  let y = 610;
  for (const [k, v] of recapLines(r, currency).slice(0, 6)) {
    ctx.fillStyle = "rgba(255,255,255,0.08)"; ctx.beginPath(); ctx.roundRect(70, y - 62, W - 140, 104, 26); ctx.fill();
    ctx.fillStyle = "#fde68a"; ctx.font = font(500, 28); ctx.fillText(k, 110, y - 16);
    ctx.fillStyle = "#ffffff"; ctx.font = font(700, 40); ctx.fillText(v, 110, y + 28);
    y += 118;
  }
  ctx.fillStyle = "#fcd34d"; ctx.font = font(600, 30); ctx.fillText("NomadLedger", 80, H - 60);
}

/** The recap as a 1080×1350 picture to share (or save, where sharing files isn't possible). */
export function RecapSheet({ open, onClose, recap: r, tripName, currency }: { open: boolean; onClose: () => void; recap: Recap; tripName: string; currency: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  useEffect(() => {
    if (!open) { setBlob(null); return; }
    const t = setTimeout(() => {
      const c = ref.current; const ctx = c?.getContext("2d");
      if (!c || !ctx) return;
      drawRecap(ctx, r, tripName, currency);
      // Made before the tap: phones open the share sheet only straight from a tap.
      c.toBlob((b) => setBlob(b), "image/png");
    }, 30);
    return () => clearTimeout(t);
  }, [open, r, tripName, currency]);
  const share = () => {
    if (!blob) return;
    void saveBlob(`${tripName.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "trip"}-recap.png`, blob).then((x) => { if (x === "saved") toast("Image saved"); });
  };
  return (
    <Sheet open={open} onClose={onClose} title="Trip recap"
      footer={<button className="btn btn-primary w-full" disabled={!blob || r.count === 0} onClick={share}><Share2 size={16} /> Share</button>}>
      {r.count === 0 ? <p className="text-muted">Nothing spent yet. The recap fills in as expenses come in.</p> : null}
      <canvas ref={ref} width={W} height={H} className="w-full rounded-2xl" role="img" aria-label={`Recap of ${tripName}: ${short(r.total, currency)} spent over ${r.days} days`} />
      <p className="mt-2 text-[13px] text-muted">Totals only, no one&apos;s debts. Safe to post in the group.</p>
    </Sheet>
  );
}

/** A small "Trip so far" card for friends' pages. */
export function RecapCard({ recap: r, tripName, currency }: { recap: Recap; tripName: string; currency: string }) {
  const [open, setOpen] = useState(false);
  if (r.count === 0) return null;
  return (
    <section className="card mb-5 p-4" aria-label="Trip so far">
      <div className="flex items-baseline justify-between gap-3">
        <p className="display text-[17px] font-bold">Trip so far</p>
        <button type="button" className="text-[14px] font-semibold text-brand" onClick={() => setOpen(true)}>Share</button>
      </div>
      <p className="mt-1 text-[14px]"><strong className="num">{short(r.total, currency)}</strong> over {r.days} {r.days === 1 ? "day" : "days"} · <span className="num">{short(r.perPerson, currency)}</span> each</p>
      <ul className="mt-2 space-y-1 text-[13px] text-muted">
        {recapLines(r, currency).slice(1).map(([k, v]) => <li key={k}>{k}: <span className="text-ink">{v}</span></li>)}
      </ul>
      <RecapSheet open={open} onClose={() => setOpen(false)} recap={r} tripName={tripName} currency={currency} />
    </section>
  );
}

/* ---------------------------------------------------------------- friends' page wrappers */

/** Friends' page: the check-in, picked by the phone's own clock (the page may be a saved copy). */
export function GuestCheckin({ days, currency }: { days: DaySummaryJson[]; currency: string }) {
  const map = useMemoOnce(() => daysFromJson(days), days);
  return <CheckinCard days={map} currency={currency} />;
}
export function GuestRecap({ recap, tripName, currency }: { recap: RecapJson; tripName: string; currency: string }) {
  const r = useMemoOnce(() => recapFromJson(recap), recap);
  return <RecapCard recap={r} tripName={tripName} currency={currency} />;
}
function useMemoOnce<T>(make: () => T, dep: unknown): T {
  const ref = useRef<{ dep: unknown; v: T } | null>(null);
  if (!ref.current || ref.current.dep !== dep) ref.current = { dep, v: make() };
  return ref.current.v;
}
