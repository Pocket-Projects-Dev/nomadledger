/**
 * Split a bill by what each person had. Items are assigned to people; tax, tip or service is
 * spread in proportion to what each person's items cost. Returns exact shares in minor units
 * that always add up to the bill total, ties going to the lowest id, like the rest of the app.
 */
export type BillItem = { name: string; minor: bigint; memberIds: string[] };

export function itemsToShares(items: BillItem[], extraMinor: bigint): { total: bigint; shares: Record<string, bigint> } {
  const base = new Map<string, bigint>();
  const addLargestRemainder = (amount: bigint, weights: Array<[string, bigint]>, into: Map<string, bigint>) => {
    const sumW = weights.reduce((s, [, w]) => s + w, 0n);
    if (sumW === 0n || amount === 0n) return;
    let given = 0n;
    const parts = weights.map(([id, w]) => {
      const exact = amount * w;
      const floor = exact / sumW;
      given += floor;
      return { id, floor, rem: exact % sumW };
    });
    parts.sort((a, b) => (a.rem === b.rem ? (a.id < b.id ? -1 : 1) : a.rem > b.rem ? -1 : 1));
    let left = amount - given;
    for (const p of parts) { if (left === 0n) break; p.floor += 1n; left -= 1n; }
    for (const p of parts) into.set(p.id, (into.get(p.id) ?? 0n) + p.floor);
  };
  for (const it of items) {
    if (it.minor <= 0n || it.memberIds.length === 0) continue;
    addLargestRemainder(it.minor, it.memberIds.map((id) => [id, 1n] as [string, bigint]), base);
  }
  const shares = new Map(base);
  if (extraMinor > 0n) addLargestRemainder(extraMinor, [...base.entries()], shares);
  const itemsTotal = [...base.values()].reduce((s, v) => s + v, 0n);
  return { total: itemsTotal + (itemsTotal > 0n ? extraMinor : 0n), shares: Object.fromEntries(shares) };
}
