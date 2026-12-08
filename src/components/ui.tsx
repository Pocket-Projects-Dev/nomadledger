"use client";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { formatMoney } from "@/lib/money/money";

/* ---------- bottom sheet with drag-to-dismiss ---------- */

export function Sheet({ open, onClose, title, children, footer }: {
  open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode;
}) {
  const [dragY, setDragY] = useState(0);
  const start = useRef<number | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <>
      <div className="sheet-backdrop" onClick={onClose} aria-hidden />
      <div
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={dragY ? { transform: `translateY(${dragY}px)`, transition: "none" } : undefined}
      >
        <div
          className="cursor-grab pb-1"
          onPointerDown={(e) => { start.current = e.clientY; (e.target as HTMLElement).setPointerCapture(e.pointerId); }}
          onPointerMove={(e) => { if (start.current !== null) setDragY(Math.max(0, e.clientY - start.current)); }}
          onPointerUp={() => { if (dragY > 110) onClose(); setDragY(0); start.current = null; }}
          onPointerCancel={() => { setDragY(0); start.current = null; }}
        >
          <div className="sheet-handle" />
          <h2 className="display px-5 pt-1 pb-2 text-[20px] font-bold">{title}</h2>
        </div>
        <div className="sheet-body">{children}</div>
        {footer ? <div className="border-t border-line px-5 py-3">{footer}</div> : null}
      </div>
    </>
  );
}

/* ---------- money ---------- */

export function Money({ minor, currency, className }: { minor: bigint | string; currency: string; className?: string }) {
  const v = typeof minor === "string" ? BigInt(minor) : minor;
  return <span className={`num ${className ?? ""}`}>{formatMoney(v, currency)}</span>;
}

/** Counts to its new value over 300 ms when it changes. */
/** Size class for big hero amounts, so lakh and crore figures fit the card. */
export function amountSizeClass(minor: bigint, currency: string): string {
  const len = formatMoney(minor < 0n ? -minor : minor, currency).length;
  return len > 13 ? "is-xlong" : len > 10 ? "is-long" : "";
}

/** Whole units for big totals in tight spots: ₹2,74,350 instead of ₹2,74,350.00. */
export function formatShort(minor: bigint, currency: string): string {
  const full = formatMoney(minor, currency);
  return full.replace(/[.,]00(?=\D*$)/, "").replace(/\.00$/, "");
}

export function RollingMoney({ minor, currency, className, short }: { minor: bigint; currency: string; className?: string; short?: boolean }) {
  const [shown, setShown] = useState(minor);
  const from = useRef(minor);
  useEffect(() => {
    const target = minor;
    const begin = from.current;
    if (begin === target) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) { setShown(target); from.current = target; return; }
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const p = Math.min(1, (t - t0) / 300);
      const eased = 1 - Math.pow(1 - p, 3);
      const diff = Number(target - begin);
      setShown(begin + BigInt(Math.round(diff * eased)));
      if (p < 1) raf = requestAnimationFrame(step);
      else { setShown(target); from.current = target; }
    };
    raf = requestAnimationFrame(step);
    return () => { cancelAnimationFrame(raf); from.current = target; };
  }, [minor]);
  return <span className={`num ${className ?? ""}`}>{short ? formatShort(shown, currency) : formatMoney(shown, currency)}</span>;
}

/* ---------- avatar ---------- */

const HUES = [168, 32, 262, 200, 340, 88, 12, 228];
export function Avatar({ name, id, size = 34 }: { name: string; id: string; size?: number }) {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  const hue = HUES[h % HUES.length];
  const initials = name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("") || "?";
  return (
    <span
      aria-hidden
      className="inline-grid shrink-0 place-items-center rounded-full font-bold"
      style={{ width: size, height: size, fontSize: size * 0.38, background: `hsl(${hue} 60% 88%)`, color: `hsl(${hue} 55% 26%)` }}
    >
      {initials}
    </span>
  );
}

/* ---------- segmented control ---------- */

export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void; label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="tabbar" data-count={options.length} style={{ gridTemplateColumns: `repeat(${options.length}, 1fr)` }}>
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={value === o.value} className="tab" onClick={() => onChange(o.value)} type="button">
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ---------- toast with undo ---------- */

type ToastState = { id: number; text: string; actionLabel?: string; action?: () => void } | null;
let toastState: ToastState = null;
const toastListeners = new Set<() => void>();
let toastTimer: ReturnType<typeof setTimeout> | null = null;

export function toast(text: string, action?: { label: string; run: () => void }) {
  toastState = { id: Date.now(), text, actionLabel: action?.label, action: action?.run };
  toastListeners.forEach((l) => l());
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastState = null; toastListeners.forEach((l) => l()); }, 5000);
}

export function Toaster() {
  const t = useSyncExternalStore(
    (fn) => { toastListeners.add(fn); return () => toastListeners.delete(fn); },
    () => toastState,
    () => null,
  );
  if (!t) return null;
  return (
    <div className="toast" role="status" key={t.id}>
      <span>{t.text}</span>
      {t.action ? (
        <button
          className="rounded-lg px-3 py-1.5 font-semibold text-accent"
          onClick={() => { t.action?.(); toastState = null; toastListeners.forEach((l) => l()); }}
        >
          {t.actionLabel}
        </button>
      ) : null}
    </div>
  );
}

/* ---------- online status ---------- */

export function useOnline(): boolean {
  return useSyncExternalStore(
    (fn) => { window.addEventListener("online", fn); window.addEventListener("offline", fn); return () => { window.removeEventListener("online", fn); window.removeEventListener("offline", fn); }; },
    () => navigator.onLine,
    () => true,
  );
}

export function Empty({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div className="px-6 py-14 text-center">
      <p className="display text-[20px] font-bold">{title}</p>
      <p className="mx-auto mt-2 max-w-[34ch] text-muted">{body}</p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function haptic(ms = 10) {
  try { navigator.vibrate?.(ms); } catch { /* not supported on iOS; nothing depends on it */ }
}

/**
 * Runs a save at most once at a time, so a double tap can't create two expenses.
 * Returns [busy, run]; while busy, further calls are ignored.
 */
export function useSubmit(): [boolean, (fn: () => Promise<void> | void) => Promise<void>] {
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const run = useCallback(async (fn: () => Promise<void> | void) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    try {
      await fn();
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }, []);
  return [busy, run];
}

/** Screen-reader text for an amount, e.g. "₹450.00" rather than "45000". */
export const spokenMoney = (minor: bigint | string, currency: string) => formatMoney(typeof minor === "string" ? BigInt(minor) : minor, currency);
