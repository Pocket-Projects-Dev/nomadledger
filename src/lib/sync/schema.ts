import { z } from "zod";

/** Shared contract between the device and the server. Amounts are integer strings (minor units). */

const uuid = z.string().uuid();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const currency = z.string().regex(/^[A-Z]{3}$/);
const intString = z.string().regex(/^\d{1,16}$/);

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
  fxRate: z.string().regex(/^\d+(\.\d+)?$/),
  fxRateDate: isoDate.nullable(),
  fxMethod: z.enum(["same", "daily", "manual", "provisional"]),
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

const base = { opId: uuid, entityId: uuid, baseVersion: z.number().int().min(0), deleted: z.boolean(), clientTs: z.string() };

export const OpSchema = z.discriminatedUnion("entity", [
  z.object({ ...base, entity: z.literal("trip"), data: TripDataSchema }),
  z.object({ ...base, entity: z.literal("member"), data: MemberDataSchema }),
  z.object({ ...base, entity: z.literal("expense"), data: ExpenseDataSchema }),
  z.object({ ...base, entity: z.literal("settlement"), data: SettlementDataSchema }),
]);

export const PushBodySchema = z.object({ ops: z.array(OpSchema).min(1).max(50) });

export type SplitSpecData = z.infer<typeof SplitSpecSchema>;
export type TripData = z.infer<typeof TripDataSchema>;
export type MemberData = z.infer<typeof MemberDataSchema>;
export type ExpenseData = z.infer<typeof ExpenseDataSchema>;
export type SettlementData = z.infer<typeof SettlementDataSchema>;
export type Op = z.infer<typeof OpSchema>;
export type Entity = Op["entity"];

export type OpResult = {
  opId: string;
  status: "applied" | "duplicate" | "conflict" | "rejected";
  version?: number;
  row?: Record<string, unknown>;
  error?: string;
};

export type PullResponse = {
  trips: Record<string, unknown>[];
  members: Record<string, unknown>[];
  expenses: Record<string, unknown>[];
  settlements: Record<string, unknown>[];
  history: Record<string, unknown>[];
  cursor: number;
  more: boolean;
};
