import { z } from "zod";

/** Shared contract between the device and the server. Amounts are integer strings (minor units). */

const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const currency = z.string().regex(/^[A-Z]{3}$/);
const intString = z.string().regex(/^\d{1,16}$/);
const rateString = z.string().regex(/^\d+(\.\d+)?$/);

export const SplitSpecSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("equal"), members: z.array(uuid).min(1) }),
  z.object({ type: z.literal("exact"), amounts: z.record(uuid, intString) }),
  z.object({ type: z.literal("percent"), bps: z.record(uuid, z.number().int().min(0).max(10000)) }),
  z.object({ type: z.literal("shares"), shares: z.record(uuid, z.number().int().min(0).max(1000)) }),
]);

export const TripDataSchema = z.object({
  name: z.string().trim().min(1).max(80),
  emoji: z.string().max(16),
  baseCurrency: currency,
  startDate: isoDate.nullable(),
  endDate: isoDate.nullable(),
  simplifyDebts: z.boolean(),
  shareToken: uuid.nullable(),
  budget: intString.nullable().optional(),
  closedAt: z.string().max(40).nullable().optional(),
});

export const MemberDataSchema = z.object({
  tripId: uuid,
  displayName: z.string().trim().min(1).max(60),
  upiId: z.string().trim().max(256).nullable(),
  isOwner: z.boolean(),
});

export const ExpenseDataSchema = z.object({
  tripId: uuid,
  title: z.string().trim().min(1).max(120),
  category: z.string().max(32),
  localDate: isoDate,
  originalAmount: intString,
  originalCurrency: currency,
  fxRate: rateString,
  fxRateDate: isoDate.nullable(),
  fxMethod: z.enum(["same", "daily", "manual", "provisional"]),
  fxRefRate: rateString.nullable().optional(),
  walletId: uuid.nullable().optional(),
  payMethod: z.enum(["cash", "card", "upi", "other"]).nullable().optional(),
  payerMemberId: uuid,
  split: SplitSpecSchema,
  notes: z.string().max(500).nullable(),
  // Filled in by the device for instant display; the server recomputes and overrides both.
  baseAmount: intString.optional(),
  shares: z.record(uuid, intString).optional(),
});

export const SettlementDataSchema = z.object({
  tripId: uuid,
  fromMemberId: uuid,
  toMemberId: uuid,
  amount: intString,
  method: z.enum(["upi", "cash", "bank", "other"]),
  note: z.string().max(200).nullable(),
  localDate: isoDate,
});

export const WalletDataSchema = z.object({
  tripId: uuid,
  name: z.string().trim().min(1).max(60),
  holderMemberId: uuid,
  currency: z.string().regex(/^[A-Z]{3}$/),
  kind: z.enum(["debit", "credit", "forex"]).optional(),
  // Only the last four digits, ever.
  last4: z.string().regex(/^\d{4}$/).nullable().optional(),
  fxFeeBps: z.number().int().min(0).max(2000).nullable().optional(),
});

export const TopupDataSchema = z.object({
  tripId: uuid,
  walletId: uuid,
  memberId: uuid,
  amount: intString,
  loadedAmount: intString.nullable(),
  localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  note: z.string().max(200).nullable(),
});

const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const PlanItemDataSchema = z.object({
  tripId: uuid,
  kind: z.enum(["base", "place", "stay", "pack", "doc", "idea", "note"]),
  parentId: uuid.nullable(),
  area: z.string().max(60).nullable(),
  title: z.string().trim().min(1).max(120),
  note: z.string().max(2000).nullable(),
  url: z.string().max(1000).regex(/^https?:\/\//).nullable(),
  startsOn: isoDay.nullable(),
  endsOn: isoDay.nullable(),
  scope: z.enum(["each", "shared", "some"]).nullable(),
  assigneeIds: z.array(uuid).max(50),
  position: z.number().int().min(0).max(100000),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional(),
  filePath: z.string().max(300).nullable().optional(),
  fileName: z.string().min(1).max(200).nullable().optional(),
  fileType: z.enum(["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic"]).nullable().optional(),
  fileSize: z.number().int().min(1).max(4194304).nullable().optional(),
});

export const PlanCheckDataSchema = z.object({
  tripId: uuid,
  itemId: uuid,
  memberId: uuid,
  checked: z.boolean(),
});

export const ClaimDataSchema = z.object({
  tripId: uuid,
  status: z.enum(["pending", "accepted", "declined"]),
  settlementId: uuid.nullable(),
});

const base = { opId: uuid, entityId: uuid, baseVersion: z.number().int().min(0), deleted: z.boolean(), clientTs: z.string() };

export const OpSchema = z.discriminatedUnion("entity", [
  z.object({ ...base, entity: z.literal("trip"), data: TripDataSchema }),
  z.object({ ...base, entity: z.literal("member"), data: MemberDataSchema }),
  z.object({ ...base, entity: z.literal("expense"), data: ExpenseDataSchema }),
  z.object({ ...base, entity: z.literal("settlement"), data: SettlementDataSchema }),
  z.object({ ...base, entity: z.literal("claim"), data: ClaimDataSchema }),
  z.object({ ...base, entity: z.literal("wallet"), data: WalletDataSchema }),
  z.object({ ...base, entity: z.literal("topup"), data: TopupDataSchema }),
  z.object({ ...base, entity: z.literal("planitem"), data: PlanItemDataSchema }),
  z.object({ ...base, entity: z.literal("plancheck"), data: PlanCheckDataSchema }),
]);

/** The body is checked loosely; each op is then validated on its own so one bad op can't sink the batch. */
export const PushBodySchema = z.object({ ops: z.array(z.unknown()).min(1).max(50) });

export type SplitSpecData = z.infer<typeof SplitSpecSchema>;
export type TripData = z.infer<typeof TripDataSchema>;
export type MemberData = z.infer<typeof MemberDataSchema>;
export type ExpenseData = z.infer<typeof ExpenseDataSchema>;
export type SettlementData = z.infer<typeof SettlementDataSchema>;
export type Op = z.infer<typeof OpSchema>;
export type Entity = Op["entity"];

/**
 * applied / duplicate: done. conflict: changed on another device, needs a decision.
 * rejected: the server will never accept it as it is. retry: not yet (something it depends on
 * hasn't synced, or a temporary database problem); the device keeps it and tries again later.
 */
export type OpResult = {
  opId: string;
  status: "applied" | "duplicate" | "conflict" | "rejected" | "retry";
  version?: number;
  row?: Record<string, unknown>;
  error?: string;
};

export type PushResponse = {
  results: OpResult[];
  /** Set when the server stopped part-way because the database can't take writes right now. */
  halted?: { reason: string; kind: "setup" | "unavailable" };
};

export type PullResponse = {
  trips: Record<string, unknown>[];
  members: Record<string, unknown>[];
  expenses: Record<string, unknown>[];
  settlements: Record<string, unknown>[];
  /** Friends' "I've paid" claims; absent from servers before migration 005. */
  claims?: Record<string, unknown>[];
  /** Shared cards and top-ups; absent from servers before migration 006. */
  wallets?: Record<string, unknown>[];
  topups?: Record<string, unknown>[];
  /** The trip plan; absent from servers before migration 010. */
  planItems?: Record<string, unknown>[];
  planChecks?: Record<string, unknown>[];
  history: Record<string, unknown>[];
  cursor: number;
  more: boolean;
  /**
   * v15 with migration 015: one cursor per trip (the pull was asked with ?c=). When absent, the
   * server is on schema 14 and `cursor` is the single cursor, exactly as before.
   */
  tripCursors?: Record<string, number>;
  /** Every trip this account can see right now (owner or organiser). */
  visible?: string[];
  /** Organiser rows for those trips. */
  organisers?: OrganiserRow[];
};

/** One person who runs a trip with its owner (migration 015). */
export type OrganiserRow = { trip_id: string; member_id: string; user_id: string; added_at: string };
