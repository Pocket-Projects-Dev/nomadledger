"use client";
import { useState } from "react";
import { Plus, X } from "lucide-react";
import { itemsToShares } from "@/lib/ledger/items";
import type { LocalMember } from "@/lib/local/types";
import { formatMoney, parseAmount } from "@/lib/money/money";
import { Avatar } from "./ui";

type Row = { name: string; amount: string; ids: string[] };

/** Split a bill line by line: who had what, with tax/tip shared in proportion. */
export function ItemsEditor({ members, currency, onApply, onCancel }: {
  members: LocalMember[]; currency: string; onApply: (total: bigint, shares: Record<string, bigint>) => void; onCancel: () => void;
}) {
  const all = members.map((m) => m.id);
  const [rows, setRows] = useState<Row[]>([{ name: "", amount: "", ids: all }]);
  const [extra, setExtra] = useState("");
  const items = rows.map((r) => ({ name: r.name, minor: parseAmount(r.amount || "0", currency) ?? 0n, memberIds: r.ids }));
  const extraMinor = extra.trim() ? parseAmount(extra, currency) ?? 0n : 0n;
  const { total, shares } = itemsToShares(items, extraMinor);
  const set = (i: number, patch: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const name = (m: LocalMember) => (m.isOwner ? "You" : m.displayName);

  return (
    <div className="mb-3 rounded-xl border border-line p-3">
      <p className="mb-2 text-[13px] text-muted">Add each item and tap who had it. Tax, tip or service is shared in proportion.</p>
      <ul className="space-y-3">
        {rows.map((r, i) => (
          <li key={i} className="rounded-lg bg-sunken p-2">
            <div className="flex gap-2">
              <input className="field min-w-0 flex-1" placeholder={`Item ${i + 1}`} value={r.name} onChange={(e) => set(i, { name: e.target.value })} aria-label={`Item ${i + 1} name`} />
              <input className="field num shrink-0" style={{ width: 110 }} inputMode="decimal" placeholder="0" value={r.amount} onChange={(e) => set(i, { amount: e.target.value.replace(/[^\d.]/g, "") })} aria-label={`Item ${i + 1} amount`} />
              {rows.length > 1 ? <button type="button" className="grid size-11 shrink-0 place-items-center text-muted" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label={`Remove item ${i + 1}`}><X size={16} /></button> : null}
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {members.map((m) => (
                <button key={m.id} type="button" className="chip py-1 text-[13px]" aria-pressed={r.ids.includes(m.id)}
                  onClick={() => set(i, { ids: r.ids.includes(m.id) ? r.ids.filter((x) => x !== m.id) : [...r.ids, m.id] })}>
                  <Avatar name={m.displayName} id={m.id} size={18} /> {name(m)}
                </button>
              ))}
            </div>
          </li>
        ))}
      </ul>
      <button type="button" className="mt-2 flex items-center gap-1 text-[14px] text-brand" onClick={() => setRows([...rows, { name: "", amount: "", ids: all }])}><Plus size={15} /> Add item</button>
      <label className="label mt-3" htmlFor="items-extra">Tax, tip or service ({currency})</label>
      <input id="items-extra" className="field num" inputMode="decimal" placeholder="0" value={extra} onChange={(e) => setExtra(e.target.value.replace(/[^\d.]/g, ""))} />
      {total > 0n ? (
        <ul className="mt-3 space-y-1 text-[14px]">
          {members.filter((m) => shares[m.id]).map((m) => (
            <li key={m.id} className="flex justify-between"><span>{name(m)}</span><span className="num font-semibold">{formatMoney(shares[m.id], currency)}</span></li>
          ))}
          <li className="flex justify-between border-t border-line pt-1 text-muted"><span>Bill total</span><span className="num">{formatMoney(total, currency)}</span></li>
        </ul>
      ) : null}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button type="button" className="btn btn-quiet" onClick={onCancel}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={total <= 0n} onClick={() => onApply(total, shares)}>Use this split</button>
      </div>
    </div>
  );
}
