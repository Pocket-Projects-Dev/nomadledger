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
  version: number; // last version the server confirmed (0 = never synced)
  deleted: boolean;
  updatedAt: string;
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
  entity: "trip" | "member" | "expense" | "settlement" | "claim";
  entityId: string;
  tripId: string;
  serverVersion: number;
  serverRow: Record<string, unknown>;
  detectedAt: string;
};

export type FxCacheRow = { key: string; pair: string; date: string; rate: string; rateDate: string; fetchedAt: string };

export type MetaRow = { key: string; value: unknown };
