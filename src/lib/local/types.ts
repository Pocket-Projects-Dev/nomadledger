import type { SplitSpec } from "../ledger/split.ts";

export type LocalTrip = {
  id: string;
  name: string;
  emoji: string;
  baseCurrency: string;
  startDate: string | null;
  endDate: string | null;
  simplifyDebts: boolean;
  shareToken: string | null;
  /** Optional spending budget for the whole trip, in base-currency minor units. */
  budget?: string | null;
  /** Set when the trip is closed and settling up; cleared when reopened. */
  closedAt?: string | null;
  version: number; // last version the server confirmed (0 = never synced)
  deleted: boolean;
  updatedAt: string;
  /** The account that owns the trip, as the server said. Absent on trips made here and not yet pulled back. */
  ownerId?: string;
};

export type LocalMember = {
  id: string;
  tripId: string;
  displayName: string;
  upiId: string | null;
  isOwner: boolean;
  version: number;
  deleted: boolean;
  updatedAt: string;
};

export type FxMethod = "same" | "daily" | "manual" | "provisional";

export type LocalExpense = {
  id: string;
  tripId: string;
  title: string;
  category: string;
  localDate: string;
  originalAmount: string;
  originalCurrency: string;
  fxRate: string;
  fxRateDate: string | null;
  fxMethod: FxMethod;
  /** Official daily rate on the day, kept when the rate came from what a card actually charged. */
  fxRefRate?: string | null;
  /** Set when the expense was paid with a shared card (the card's holder is then the payer). */
  walletId?: string | null;
  /** How it was paid: cash, UPI, a card (walletId says which), or other. */
  payMethod?: PayMethod | null;
  baseAmount: string;
  payerMemberId: string;
  split: SplitSpec;
  shares: Record<string, string>;
  notes: string | null;
  version: number;
  deleted: boolean;
  createdAt: string;
  updatedAt: string;
};

export type LocalSettlement = {
  id: string;
  tripId: string;
  fromMemberId: string;
  toMemberId: string;
  amount: string;
  method: "upi" | "cash" | "bank" | "other";
  note: string | null;
  localDate: string;
  version: number;
  deleted: boolean;
  createdAt: string;
  updatedAt: string;
};

/** A card everyone tops up (usually yours). Spends paid with it count as paid by its holder. */
export type CardKind = "debit" | "credit" | "forex";
export type PayMethod = "cash" | "card" | "upi" | "other";

export type LocalWallet = {
  id: string;
  tripId: string;
  name: string;
  holderMemberId: string;
  currency: string;
  /** debit, credit or forex. Credit cards are never topped up. */
  kind?: CardKind;
  /** Only ever the last four digits. Full card numbers are never stored. */
  last4?: string | null;
  /** Foreign-transaction fee in basis points (413 = 4.13%), GST included if chosen. */
  fxFeeBps?: number | null;
  version: number;
  deleted: boolean;
  createdAt: string;
  updatedAt: string;
};

/** Money someone put on a shared card. From anyone but the holder, it counts as paid to the holder. */
export type LocalTopup = {
  id: string;
  tripId: string;
  walletId: string;
  memberId: string;
  /** What they paid, in the trip's currency (minor units). */
  amount: string;
  /** What reached the card, in the card's currency (minor units), when it differs. */
  loadedAmount: string | null;
  localDate: string;
  note: string | null;
  version: number;
  deleted: boolean;
  createdAt: string;
  updatedAt: string;
};

export type PlanKind = "base" | "place" | "stay" | "pack" | "doc" | "idea" | "note";
export type PackScope = "each" | "shared" | "some";

/**
 * One thing in the trip plan. A base is a stop ("Colombo, 2 nights"); places, stays and ideas can
 * sit under it. Pack items are the packing list. Nothing here is money.
 */
export type LocalPlanItem = {
  id: string;
  tripId: string;
  kind: PlanKind;
  parentId: string | null;
  area: string | null;
  title: string;
  note: string | null;
  url: string | null;
  startsOn: string | null;
  endsOn: string | null;
  /** Packing: everyone packs their own, one person brings it for all, or just some people. */
  scope: PackScope | null;
  /** Packing: who packs it. Documents: who can see it on their own link (empty = everyone on the trip). */
  assigneeIds: string[];
  position: number;
  /** A friend who added it from their page, or null for you. */
  addedBy: string | null;
  /** Map pin. Optional: rows saved by the app before v9 don't have it. */
  lat?: number | null;
  lng?: number | null;
  /** An attached PDF or photo, kept in the private trip-files bucket at <trip>/<item>/<name>. */
  filePath?: string | null;
  fileName?: string | null;
  fileType?: string | null;
  fileSize?: number | null;
  version: number;
  deleted: boolean;
  createdAt: string;
  updatedAt: string;
};

/** A tick: someone packed it, or the group did it. */
export type LocalPlanCheck = {
  id: string;
  tripId: string;
  itemId: string;
  memberId: string;
  checked: boolean;
  version: number;
  updatedAt: string;
};

/** A friend's "I've paid" from their page. Never money until you confirm it. */
export type LocalClaim = {
  id: string;
  tripId: string;
  fromMemberId: string;
  toMemberId: string;
  amount: string;
  method: "upi" | "cash" | "bank" | "other";
  note: string | null;
  status: "pending" | "accepted" | "declined";
  settlementId: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
};

export type LocalHistory = {
  id: number;
  tripId: string;
  entity: string;
  entityId: string;
  version: number;
  deleted: boolean;
  snapshot: Record<string, unknown>;
  createdAt: string;
};

export type LocalConflict = {
  entityKey: string;
  entity: "trip" | "member" | "expense" | "settlement" | "claim" | "wallet" | "topup" | "planitem" | "plancheck";
  entityId: string;
  tripId: string;
  serverVersion: number;
  serverRow: Record<string, unknown>;
  detectedAt: string;
};

export type FxCacheRow = { key: string; pair: string; date: string; rate: string; rateDate: string; fetchedAt: string };

export type MetaRow = { key: string; value: unknown };
