"use client";
import { useEffect, useMemo, useState } from "react";
import { isLikelyDuplicate, parseStatement, type StatementRow } from "@/lib/import/statement";
import { guessCategory } from "@/lib/quick/parse";
import { pickRate } from "@/lib/fx/pick";
import { saveExpense } from "@/lib/local/repo";
import { walletState } from "@/lib/ledger/wallets";
import type { LocalExpense, LocalMember, LocalTopup, LocalTrip, LocalWallet } from "@/lib/local/types";
import { formatMoney } from "@/lib/money/money";
import { Sheet, toast, useSubmit } from "./ui";

/** Paste transactions from the card app or a bank statement; tick the spends to add. */
export function ImportSheet({ open, onClose, trip, members, wallets, topups, expenses }: {
  open: boolean; onClose: () => void; trip: LocalTrip; members: LocalMember[]; wallets: LocalWallet[]; topups: LocalTopup[]; expenses: LocalExpense[];
}) {
  const owner = members.find((m) => m.isOwner) ?? members[0];
  const [text, setText] = useState("");
  const [paidWith, setPaidWith] = useState("");
  const [rows, setRows] = useState<Array<StatementRow & { pick: boolean; dup: boolean }> | null>(null);
  const [busy, submit] = useSubmit();
  useEffect(() => {
    if (!open) return;
    setText(""); setRows(null);
    setPaidWith(wallets[0] ? `w:${wallets[0].id}` : `m:${owner?.id ?? ""}`);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const wallet = paidWith.startsWith("w:") ? wallets.find((w) => `w:${w.id}` === paidWith) : undefined;
  const payerId = wallet ? wallet.holderMemberId : paidWith.slice(2);
  const live = useMemo(() => expenses.filter((e) => !e.deleted), [expenses]);

  function read() {
    const parsed = parseStatement(text, { defaultCurrency: wallet?.currency ?? trip.baseCurrency, year: new Date().getFullYear() });
    setRows(parsed.map((r) => { const dup = isLikelyDuplicate(r, live); return { ...r, dup, pick: !r.credit && !dup }; }));
  }

  const picked = rows?.filter((r) => r.pick) ?? [];
  const run = () => submit(async () => {
    const cardRate = wallet ? walletState(wallet, topups, expenses, trip.baseCurrency).cardRate : null;
    let added = 0; let skipped = 0;
    for (const r of picked) {
      const fx = await pickRate({ currency: r.currency, baseCurrency: trip.baseCurrency, date: r.date, cardCurrency: wallet?.currency, cardRate, feeBps: wallet?.fxFeeBps ?? null });
      if (!fx) { skipped++; continue; }
      await saveExpense({
        tripId: trip.id, title: r.description, category: guessCategory(r.description), localDate: r.date, originalAmount: r.minor.toString(),
        originalCurrency: r.currency, ...fx, walletId: wallet?.id ?? null, payerMemberId: payerId,
        split: { type: "equal", members: members.map((m) => m.id) }, notes: "Imported from statement",
      });
      added++;
    }
    toast(skipped ? `Added ${added}. ${skipped} skipped: no exchange rate on this phone yet.` : `Added ${added} ${added === 1 ? "expense" : "expenses"}, split between everyone. Tap any to adjust.`);
    onClose();
  });

  return (
    <Sheet open={open} onClose={onClose} title="Import from a statement"
      footer={rows ? (
        <button className="btn btn-primary w-full" disabled={picked.length === 0 || busy} onClick={() => void run()}>Add {picked.length} {picked.length === 1 ? "expense" : "expenses"}</button>
      ) : (
        <button className="btn btn-primary w-full" disabled={!text.trim()} onClick={read}>Read transactions</button>
      )}>
      {!rows ? (
        <>
          <p className="mb-3 text-[14px] text-muted">Copy the transaction list from your card app, bank statement or a CSV and paste it here. Nothing leaves this phone.</p>
          <label className="label" htmlFor="imp-with">Paid with</label>
          <select id="imp-with" className="field mb-3" value={paidWith} onChange={(e) => setPaidWith(e.target.value)}>
            {wallets.map((w) => <option key={w.id} value={`w:${w.id}`}>{w.name}{w.last4 ? ` ••${w.last4}` : ""} ({w.kind ?? "debit"}, {w.currency})</option>)}
            {members.map((m) => <option key={m.id} value={`m:${m.id}`}>{m.isOwner ? "You (your own card)" : `${m.displayName}'s card`}</option>)}
          </select>
          <label className="label" htmlFor="imp-text">Transactions</label>
          <textarea id="imp-text" className="field min-h-[180px] font-mono text-[13px]" value={text} onChange={(e) => setText(e.target.value)}
            placeholder={"01/12/2026  GRAB RIDE  USD 12.50\n02 Dec 2026, STARBUCKS, 4.75"} />
        </>
      ) : rows.length === 0 ? (
        <div className="text-[14px]">
          <p>Couldn&apos;t find any transactions. Each line needs a date and an amount.</p>
          <button className="btn btn-quiet mt-3 w-full" onClick={() => setRows(null)}>Edit the text</button>
        </div>
      ) : (
        <>
          <p className="mb-2 text-[13px] text-muted">Found {rows.length}. Loads, refunds and anything already logged are unticked. Everything is split between everyone; adjust any expense afterwards.</p>
          <ul className="divide-y divide-[var(--border)]">
            {rows.map((r, i) => (
              <li key={i}>
                <label className="flex items-center gap-3 py-2 text-[14px]">
                  <input type="checkbox" className="size-5 shrink-0 accent-[var(--brand)]" checked={r.pick} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, pick: e.target.checked } : x)))} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{r.description}</span>
                    <span className="text-[12px] text-muted">{r.date}{r.credit ? " · load or refund" : ""}{r.dup ? " · looks already logged" : ""}</span>
                  </span>
                  <span className="num shrink-0">{formatMoney(r.minor, r.currency)}</span>
                </label>
              </li>
            ))}
          </ul>
          <button className="mt-2 text-[13px] text-brand" onClick={() => setRows(null)}>Edit the text</button>
        </>
      )}
    </Sheet>
  );
}
