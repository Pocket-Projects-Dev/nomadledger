"use client";
import { useEffect, useRef, useState } from "react";
import { Share2 } from "lucide-react";
import { biggest, byCategory, byDay, fxCost } from "@/lib/ledger/insights";
import type { TripSummary } from "@/lib/ledger/summary";
import type { LocalExpense, LocalMember, LocalTrip } from "@/lib/local/types";
import { formatMoney } from "@/lib/money/money";
import { saveBlob } from "@/lib/share/device";
import { Sheet, toast } from "./ui";
import { categoryOf } from "./categories";

const W = 1080, H = 1350;
const short = (v: bigint, cur: string) => formatMoney(v, cur).replace(/\.00$/, "");

/** A shareable end-of-trip card, drawn on the phone. */
function draw(ctx: CanvasRenderingContext2D, trip: LocalTrip, members: LocalMember[], expenses: LocalExpense[], summary: TripSummary) {
  const base = trip.baseCurrency;
  const live = expenses.filter((e) => !e.deleted);
  const people = members.filter((m) => !m.deleted).length || 1;
  const cats = byCategory(expenses);
  const days = byDay(expenses);
  const top = biggest(expenses);
  const busiest = days.reduce<{ date: string; amount: bigint } | null>((a, d) => (!a || d.amount > a.amount ? d : a), null);
  const fx = fxCost(expenses, base);
  const font = (w: number, s: number) => `${w} ${s}px ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;

  ctx.fillStyle = "#0f3d3a"; ctx.fillRect(0, 0, W, H);
  const g = ctx.createLinearGradient(0, 0, W, H); g.addColorStop(0, "rgba(45,212,191,0.35)"); g.addColorStop(1, "rgba(15,61,58,0)");
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = "#ccfbf1"; ctx.font = font(600, 34); ctx.fillText("TRIP WRAPPED", 80, 120);
  ctx.fillStyle = "#ffffff"; ctx.font = font(800, 76);
  const title = `${trip.emoji} ${trip.name}`;
  ctx.fillText(title.length > 22 ? `${title.slice(0, 21)}…` : title, 80, 215);
  ctx.font = font(500, 34); ctx.fillStyle = "#99f6e4";
  const span = days.length ? `${days.length} ${days.length === 1 ? "day" : "days"} · ${people} people · ${live.length} expenses` : `${people} people`;
  ctx.fillText(span, 80, 270);

  ctx.fillStyle = "#ffffff"; ctx.font = font(800, 120);
  ctx.fillText(short(summary.totalSpent, base), 80, 440);
  ctx.font = font(500, 36); ctx.fillStyle = "#ccfbf1";
  ctx.fillText(`spent together · ${short(summary.totalSpent / BigInt(people), base)} each`, 80, 495);

  const stats: Array<[string, string]> = [];
  if (cats[0]) stats.push(["Most went on", `${categoryOf(cats[0].category).label} · ${short(cats[0].amount, base)}`]);
  if (busiest && days.length > 1) stats.push(["Biggest day", `${new Date(`${busiest.date}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "short" })} · ${short(busiest.amount, base)}`]);
  if (top) stats.push(["Biggest splurge", `${top.title.slice(0, 22)} · ${short(BigInt(top.baseAmount), base)}`]);
  if (fx.total > 0n) stats.push(["Lost to forex markups", short(fx.total, base)]);
  stats.push(["Settled up?", summary.settled || summary.transfers.length === 0 ? "All square 🎉" : `${summary.transfers.length} ${summary.transfers.length === 1 ? "payment" : "payments"} to go`]);
  let y = 620;
  for (const [k, v] of stats.slice(0, 5)) {
    ctx.fillStyle = "rgba(255,255,255,0.08)"; ctx.beginPath(); ctx.roundRect(70, y - 62, W - 140, 112, 28); ctx.fill();
    ctx.fillStyle = "#99f6e4"; ctx.font = font(500, 30); ctx.fillText(k, 110, y - 14);
    ctx.fillStyle = "#ffffff"; ctx.font = font(700, 42); ctx.fillText(v, 110, y + 32);
    y += 132;
  }
  ctx.fillStyle = "#5eead4"; ctx.font = font(600, 30); ctx.fillText("Split with NomadLedger", 80, H - 70);
}

export function SummarySheet({ open, onClose, trip, members, expenses, summary }: {
  open: boolean; onClose: () => void; trip: LocalTrip; members: LocalMember[]; expenses: LocalExpense[]; summary: TripSummary;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = useState(false);
  const [blob, setBlob] = useState<Blob | null>(null);
  useEffect(() => {
    if (!open) { setReady(false); setBlob(null); return; }
    const t = setTimeout(() => {
      const c = ref.current; const ctx = c?.getContext("2d");
      if (!c || !ctx) return;
      draw(ctx, trip, members, expenses, summary);
      // Made ahead of the tap: phones only open the share sheet straight from a tap.
      c.toBlob((b) => { setBlob(b); setReady(!!b); }, "image/png");
    }, 30);
    return () => clearTimeout(t);
  }, [open, trip, members, expenses, summary]);

  function share() {
    if (!blob) return;
    const name = `${trip.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-wrapped.png`;
    void saveBlob(name, blob).then((r) => { if (r === "saved") toast("Image saved"); });
  }

  return (
    <Sheet open={open} onClose={onClose} title="Trip Wrapped"
      footer={<button className="btn btn-primary w-full" disabled={!ready} onClick={share}><Share2 size={16} /> Share image</button>}>
      <canvas ref={ref} width={W} height={H} className="w-full rounded-2xl" role="img" aria-label={`Summary of ${trip.name}: ${formatMoney(summary.totalSpent, trip.baseCurrency)} spent`} />
      <p className="mt-2 text-[13px] text-muted">Totals only, no names or who owes whom, so it&apos;s safe to post anywhere.</p>
    </Sheet>
  );
}
