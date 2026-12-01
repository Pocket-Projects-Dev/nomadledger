"use client";
import { useMemo, useState } from "react";
import { Zap } from "lucide-react";
import { parseQuickAdd } from "@/lib/quick/parse";
import { saveExpense, setExpenseDeleted, todayLocal } from "@/lib/local/repo";
import { pickRate } from "@/lib/fx/pick";
import { walletState } from "@/lib/ledger/wallets";
import type { LocalExpense, LocalMember, LocalTopup, LocalTrip, LocalWallet } from "@/lib/local/types";
import { formatMoney } from "@/lib/money/money";
import { haptic, toast, useSubmit } from "./ui";
import { categoryOf } from "./categories";

/** One line, one expense: "dinner 2400 all", "ferry $30 card", "taxi 500 bala chitra paid by dev". */
export function QuickAdd({ trip, members, wallets, topups, expenses, lastCurrency }: {
  trip: LocalTrip; members: LocalMember[]; wallets: LocalWallet[]; topups: LocalTopup[]; expenses: LocalExpense[]; lastCurrency?: string;
}) {
  const [text, setText] = useState("");
  const [busy, submit] = useSubmit();
  const ctx = useMemo(() => ({
    members: members.map((m) => ({ id: m.id, name: m.displayName, isOwner: m.isOwner })),
    wallets: wallets.map((w) => ({ id: w.id, name: w.name, holderMemberId: w.holderMemberId, currency: w.currency })),
    baseCurrency: trip.baseCurrency, lastCurrency,
  }), [members, wallets, trip.baseCurrency, lastCurrency]);
  const parsed = text.trim() ? parseQuickAdd(text, ctx) : null;
  const nameOf = (id: string) => (members.find((m) => m.id === id)?.isOwner ? "You" : members.find((m) => m.id === id)?.displayName ?? "?");

  const add = () => submit(async () => {
    if (!parsed?.ok) return;
    const d = parsed.draft;
    const date = todayLocal();
    const wallet = d.walletId ? wallets.find((w) => w.id === d.walletId) : undefined;
    const cardRate = wallet ? walletState(wallet, topups, expenses, trip.baseCurrency).cardRate : null;
    const fx = await pickRate({ currency: d.currency, baseCurrency: trip.baseCurrency, date, cardCurrency: wallet?.currency, cardRate, feeBps: wallet?.fxFeeBps ?? null });
    if (!fx) { toast(`No ${d.currency} rate saved on this phone yet. Use + to enter the rate.`); return; }
    const id = await saveExpense({
      tripId: trip.id, title: d.title, category: d.category, localDate: date, originalAmount: d.minor.toString(), originalCurrency: d.currency,
      ...fx, walletId: d.walletId, payMethod: d.payMethod, payerMemberId: d.payerId, split: { type: "equal", members: d.participantIds }, notes: null,
    });
    haptic(15);
    setText("");
    toast(`Added ${d.title} · ${formatMoney(d.minor, d.currency)}`, { label: "Undo", run: () => void setExpenseDeleted(id, true) });
  });

  const d = parsed?.ok ? parsed.draft : null;
  return (
    <form className="mb-4" onSubmit={(e) => { e.preventDefault(); void add(); }}>
      <div className="field-icon">
        <Zap size={16} />
        <input className="field" value={text} onChange={(e) => setText(e.target.value)} placeholder="Quick add: dinner 2400 all" aria-label="Quick add an expense"
          enterKeyHint="done" autoCapitalize="none" autoCorrect="off" />
      </div>
      {text.trim() ? (
        <div className="mt-2 flex items-center gap-2 px-1 text-[13px]">
          {d ? (
            <>
              <span className="min-w-0 flex-1 truncate text-muted">
                <span className="font-semibold text-ink">{d.title}</span> ·{" "}
                <span className={d.currency !== trip.baseCurrency ? "rounded bg-[color-mix(in_srgb,var(--accent)_20%,transparent)] px-1 font-semibold text-ink" : ""}>{formatMoney(d.minor, d.currency)}</span>
                {" "}· {categoryOf(d.category).label} ·{" "}
                {d.walletId ? `${nameOf(d.payerId)} · ${wallets.find((w) => w.id === d.walletId)?.name}` : `${nameOf(d.payerId)} paid${d.payMethod === "cash" ? " cash" : d.payMethod === "upi" ? " by UPI" : ""}`} · {d.participantIds.length === members.length ? "everyone" : d.participantIds.map(nameOf).join(", ")}
              </span>
              <button className="btn btn-primary min-h-[34px] shrink-0 px-3 text-[13px]" disabled={busy}>Add</button>
            </>
          ) : (
            <span className="text-muted">{parsed && !parsed.ok ? parsed.error : ""} Try: <em>ferry $30 card</em> · <em>taxi 500 bala chitra paid by dev</em></span>
          )}
        </div>
      ) : null}
    </form>
  );
}
