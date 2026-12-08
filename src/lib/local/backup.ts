import { z } from "zod";
import type { LocalPlanCheck, LocalPlanItem } from "./types.ts";
import type { LocalExpense, LocalMember, LocalSettlement, LocalTopup, LocalTrip, LocalWallet } from "./types.ts";

/** A whole-account backup you keep yourself. Plain JSON, readable in any text editor. */
export type Backup = {
  app: "nomadledger";
  format: 1;
  exportedAt: string;
  account: string | null;
  profile: { displayName: string; upiId: string | null; homeCurrency: string } | null;
  trips: LocalTrip[];
  members: LocalMember[];
  expenses: LocalExpense[];
  settlements: LocalSettlement[];
  /** Shared cards; missing in backups made before cards existed. */
  wallets?: LocalWallet[];
  topups?: LocalTopup[];
  /** The trip plan; missing in backups made before it existed. */
  planItems?: LocalPlanItem[];
  planChecks?: LocalPlanCheck[];
};

export function buildBackup(input: Omit<Backup, "app" | "format">): Backup {
  return { app: "nomadledger", format: 1, ...input };
}

const id = z.string().min(1).max(64);
const minor = z.string().regex(/^-?\d{1,16}$/);
const row = { id, version: z.number().int().min(0), deleted: z.boolean() };
const Trip = z.object({ ...row, name: z.string().min(1).max(80), emoji: z.string().max(16), baseCurrency: z.string().regex(/^[A-Z]{3}$/) }).passthrough();
const Member = z.object({ ...row, tripId: id, displayName: z.string().min(1).max(60), isOwner: z.boolean() }).passthrough();
const Expense = z.object({
  ...row, tripId: id, title: z.string().min(1).max(120), localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  originalAmount: minor, originalCurrency: z.string().regex(/^[A-Z]{3}$/), baseAmount: minor, payerMemberId: id,
  split: z.object({ type: z.enum(["equal", "exact", "percent", "shares"]) }).passthrough(), shares: z.record(z.string(), minor),
}).passthrough();
const Settlement = z.object({ ...row, tripId: id, fromMemberId: id, toMemberId: id, amount: minor }).passthrough();
const Wallet = z.object({ ...row, tripId: id, name: z.string().min(1).max(60), holderMemberId: id, currency: z.string().regex(/^[A-Z]{3}$/) }).passthrough();
const Topup = z.object({ ...row, tripId: id, walletId: id, memberId: id, amount: minor, loadedAmount: minor.nullable(), localDate: z.string() }).passthrough();
const BackupSchema = z.object({
  app: z.literal("nomadledger"),
  format: z.literal(1),
  exportedAt: z.string(),
  account: z.string().nullable(),
  profile: z.object({ displayName: z.string(), upiId: z.string().nullable(), homeCurrency: z.string() }).nullable(),
  trips: z.array(Trip),
  members: z.array(Member),
  expenses: z.array(Expense),
  settlements: z.array(Settlement),
  wallets: z.array(Wallet).optional(),
  topups: z.array(Topup).optional(),
  planItems: z.array(z.object({ id, tripId: id, kind: z.enum(["base", "place", "stay", "pack", "doc", "idea", "note"]), title: z.string().min(1).max(120), deleted: z.boolean(), version: z.number().int().min(0) }).passthrough()).optional(),
  planChecks: z.array(z.object({ id, tripId: id, itemId: id, memberId: id, checked: z.boolean(), version: z.number().int().min(0) }).passthrough()).optional(),
});

/** Reads a backup file. Anything that isn't a NomadLedger backup, or is damaged, is refused whole. */
export function parseBackup(text: string): { ok: true; backup: Backup } | { ok: false; error: string } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, error: "That file isn't a NomadLedger backup (it isn't valid JSON)." };
  }
  if ((json as { app?: unknown })?.app !== "nomadledger") return { ok: false, error: "That file isn't a NomadLedger backup." };
  if ((json as { format?: unknown }).format !== 1) return { ok: false, error: "This backup is from a newer version of the app. Update the app first." };
  const parsed = BackupSchema.safeParse(json);
  if (!parsed.success) {
    const where = parsed.error.issues[0]?.path.slice(0, 2).join(" ") || "the file";
    return { ok: false, error: `The backup is damaged (problem in ${where}). Nothing was changed.` };
  }
  const b = parsed.data as unknown as Backup;
  // Every person, expense and payment must belong to a trip in the same file.
  const tripIds = new Set(b.trips.map((t) => t.id));
  const orphan = [...b.members, ...b.expenses, ...b.settlements, ...(b.wallets ?? []), ...(b.topups ?? []), ...(b.planItems ?? []), ...(b.planChecks ?? [])].find((r) => !tripIds.has(r.tripId));
  if (orphan) return { ok: false, error: "The backup is incomplete (something belongs to a trip that isn't in it). Nothing was changed." };
  return { ok: true, backup: b };
}

export function backupSummary(b: Backup): string {
  const live = <T extends { deleted: boolean }>(rows: T[]) => rows.filter((r) => !r.deleted).length;
  return `${live(b.trips)} trip(s), ${live(b.expenses)} expense(s) and ${live(b.settlements)} payment(s), saved ${new Date(b.exportedAt).toLocaleString("en-IN")}`;
}
