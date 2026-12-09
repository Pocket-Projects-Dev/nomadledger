import type { LocalPlanCheck, LocalPlanItem } from "./types.ts";
import type { LocalClaim, LocalExpense, LocalHistory, LocalMember, LocalSettlement, LocalTopup, LocalTrip, LocalWallet } from "./types.ts";
import type { SplitSpec } from "../ledger/split.ts";

/** Server rows arrive in snake_case with bigint columns as JSON numbers. Convert to device records. */

const s = (v: unknown) => (v === null || v === undefined ? null : String(v));
const str = (v: unknown) => String(v ?? "");
const num = (v: unknown) => Number(v ?? 0);
const amt = (v: unknown) => {
  if (typeof v === "number") return BigInt(Math.trunc(v)).toString();
  return BigInt(String(v ?? "0")).toString();
};
const sharesOf = (v: unknown): Record<string, string> => {
  const obj = (v ?? {}) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(obj).map(([k, x]) => [k, amt(x)]));
};

export function tripFromRow(r: Record<string, unknown>): LocalTrip {
  return {
    id: str(r.id),
    name: str(r.name),
    emoji: str(r.emoji),
    baseCurrency: str(r.base_currency),
    startDate: s(r.start_date),
    endDate: s(r.end_date),
    simplifyDebts: Boolean(r.simplify_debts),
    shareToken: s(r.share_token),
    budget: r.budget === null || r.budget === undefined ? null : amt(r.budget),
    closedAt: s(r.closed_at),
    version: num(r.version),
    deleted: Boolean(r.deleted),
    updatedAt: str(r.updated_at),
    ...(r.owner_id ? { ownerId: str(r.owner_id) } : {}),
  };
}

export function memberFromRow(r: Record<string, unknown>): LocalMember {
  return {
    id: str(r.id),
    tripId: str(r.trip_id),
    displayName: str(r.display_name),
    upiId: s(r.upi_id),
    isOwner: Boolean(r.is_owner),
    version: num(r.version),
    deleted: Boolean(r.deleted),
    updatedAt: str(r.updated_at),
  };
}

export function expenseFromRow(r: Record<string, unknown>): LocalExpense {
  return {
    id: str(r.id),
    tripId: str(r.trip_id),
    title: str(r.title),
    category: str(r.category),
    localDate: str(r.local_date),
    originalAmount: amt(r.original_amount),
    originalCurrency: str(r.original_currency),
    fxRate: str(r.fx_rate),
    fxRateDate: s(r.fx_rate_date),
    fxMethod: str(r.fx_method) as LocalExpense["fxMethod"],
    fxRefRate: s(r.fx_ref_rate),
    walletId: s(r.wallet_id),
    payMethod: (s(r.pay_method) as LocalExpense["payMethod"]) ?? null,
    baseAmount: amt(r.base_amount),
    payerMemberId: str(r.payer_member_id),
    split: r.split as SplitSpec,
    shares: sharesOf(r.shares),
    notes: s(r.notes),
    version: num(r.version),
    deleted: Boolean(r.deleted),
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
  };
}

export function settlementFromRow(r: Record<string, unknown>): LocalSettlement {
  return {
    id: str(r.id),
    tripId: str(r.trip_id),
    fromMemberId: str(r.from_member_id),
    toMemberId: str(r.to_member_id),
    amount: amt(r.amount),
    method: str(r.method) as LocalSettlement["method"],
    note: s(r.note),
    localDate: str(r.local_date),
    version: num(r.version),
    deleted: Boolean(r.deleted),
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
  };
}

export function walletFromRow(r: Record<string, unknown>): LocalWallet {
  return {
    id: str(r.id), tripId: str(r.trip_id), name: str(r.name), holderMemberId: str(r.holder_member_id),
    currency: str(r.currency), version: num(r.version), deleted: !!r.deleted, createdAt: str(r.created_at), updatedAt: str(r.updated_at),
    kind: ((s(r.kind) ?? "debit") as LocalWallet["kind"]), last4: s(r.last4),
    fxFeeBps: r.fx_fee_bps === null || r.fx_fee_bps === undefined ? null : num(r.fx_fee_bps),
  };
}

export function topupFromRow(r: Record<string, unknown>): LocalTopup {
  return {
    id: str(r.id), tripId: str(r.trip_id), walletId: str(r.wallet_id), memberId: str(r.member_id), amount: amt(r.amount),
    loadedAmount: r.loaded_amount === null || r.loaded_amount === undefined ? null : amt(r.loaded_amount),
    localDate: str(r.local_date), note: s(r.note), version: num(r.version), deleted: !!r.deleted,
    createdAt: str(r.created_at), updatedAt: str(r.updated_at),
  };
}

export function planItemFromRow(r: Record<string, unknown>): LocalPlanItem {
  const ids = Array.isArray(r.assignee_ids) ? (r.assignee_ids as unknown[]).map(String) : [];
  return {
    id: str(r.id), tripId: str(r.trip_id), kind: str(r.kind) as LocalPlanItem["kind"], parentId: s(r.parent_id), area: s(r.area),
    title: str(r.title), note: s(r.note), url: s(r.url), startsOn: s(r.starts_on), endsOn: s(r.ends_on),
    scope: (s(r.scope) as LocalPlanItem["scope"]) ?? null, assigneeIds: ids, position: num(r.position), addedBy: s(r.added_by),
    version: num(r.version), deleted: !!r.deleted, createdAt: str(r.created_at), updatedAt: str(r.updated_at),
    lat: r.lat == null ? null : Number(r.lat), lng: r.lng == null ? null : Number(r.lng),
    filePath: s(r.file_path), fileName: s(r.file_name), fileType: s(r.file_type), fileSize: r.file_size == null ? null : num(r.file_size),
  };
}

export function planCheckFromRow(r: Record<string, unknown>): LocalPlanCheck {
  return {
    id: str(r.id), tripId: str(r.trip_id), itemId: str(r.item_id), memberId: str(r.member_id), checked: r.checked !== false,
    version: num(r.version), updatedAt: str(r.updated_at),
  };
}

export function claimFromRow(r: Record<string, unknown>): LocalClaim {
  return {
    id: str(r.id),
    tripId: str(r.trip_id),
    fromMemberId: str(r.from_member_id),
    toMemberId: str(r.to_member_id),
    amount: amt(r.amount),
    method: (str(r.method) || "upi") as LocalClaim["method"],
    note: s(r.note),
    status: (str(r.status) || "pending") as LocalClaim["status"],
    settlementId: s(r.settlement_id),
    version: num(r.version),
    createdAt: str(r.created_at),
    updatedAt: str(r.updated_at),
  };
}

export function historyFromRow(r: Record<string, unknown>): LocalHistory {
  return {
    id: num(r.id),
    tripId: str(r.trip_id),
    entity: str(r.entity),
    entityId: str(r.entity_id),
    version: num(r.version),
    deleted: Boolean(r.deleted),
    snapshot: (r.snapshot ?? {}) as Record<string, unknown>,
    createdAt: str(r.created_at),
  };
}

export function localFromRow(entity: string, r: Record<string, unknown>) {
  switch (entity) {
    case "trip":
      return tripFromRow(r);
    case "member":
      return memberFromRow(r);
    case "expense":
      return expenseFromRow(r);
    case "claim":
      return claimFromRow(r);
    case "wallet":
      return walletFromRow(r);
    case "planitem":
      return planItemFromRow(r);
    case "plancheck":
      return planCheckFromRow(r);
    case "topup":
      return topupFromRow(r);
    default:
      return settlementFromRow(r);
  }
}
