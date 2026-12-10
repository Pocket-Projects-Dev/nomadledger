/**
 * Decides what a database error means for one queued change.
 *
 *  reject  the change itself is wrong; retrying won't help (shown to you as "Not accepted")
 *  retry   the change is fine but can't land yet (something it depends on hasn't synced,
 *          or a momentary clash); the device keeps it and tries again on its own
 *  halt    the database can't take writes at all right now (setup incomplete, project
 *          paused, outage); stop the whole batch and back off
 *
 * Getting this wrong in the "reject" direction is what strands offline work, so anything
 * unrecognised that looks like infrastructure is treated as halt, not reject.
 */

export type DbErrorLike = { code?: string | null; message?: string | null } | null | undefined;
export type Verdict =
  | { kind: "reject"; message: string }
  | { kind: "retry"; message: string }
  | { kind: "halt"; message: string; reason: "setup" | "unavailable" };

const SETUP_CODES = new Set([
  "PGRST202", // function not found in the schema cache
  "PGRST204", // column not found
  "PGRST205", // table not found
  "42883", // undefined_function
  "42P01", // undefined_table
  "42703", // undefined_column
  "3F000", // invalid_schema_name
]);

const RETRY_CODES = new Set([
  "23503", // foreign_key_violation: a person or trip it refers to hasn't synced yet
  "40001", // serialization_failure
  "40P01", // deadlock_detected
  "55P03", // lock_not_available
  "57014", // query_canceled (statement timeout)
]);

export const SETUP_MESSAGE =
  "The database isn't set up for this version of the app. Run the newest file in database/migrations in the Supabase SQL Editor.";
export const UNAVAILABLE_MESSAGE =
  "Can't reach the database right now (the Supabase project may be paused). Your changes are safe here and will retry.";

export function classifyDbError(err: DbErrorLike): Verdict {
  const code = (err?.code ?? "").trim();
  const message = (err?.message ?? "").trim();

  if (SETUP_CODES.has(code) || /schema cache|does not exist/i.test(message)) {
    return { kind: "halt", reason: "setup", message: SETUP_MESSAGE };
  }
  if (RETRY_CODES.has(code)) {
    return { kind: "retry", message: code === "23503" ? "Waiting for something it depends on to sync first" : "Busy, trying again" };
  }
  // Connection-level failures: PostgREST's own connection codes, Postgres classes 08/53/57P,
  // or no code at all (the request never reached the database).
  if (
    code.startsWith("PGRST00") ||
    code.startsWith("08") ||
    code.startsWith("53") ||
    code.startsWith("57P") ||
    code === "" ||
    /fetch failed|network|timeout|ECONN|ENOTFOUND|socket|503|502|504/i.test(message)
  ) {
    return { kind: "halt", reason: "unavailable", message: UNAVAILABLE_MESSAGE };
  }
  return { kind: "reject", message: friendlyReject(code, message) };
}

function friendlyReject(code: string, message: string): string {
  if (code === "23514") return "The numbers didn't add up, so the server refused it. Edit and save it again.";
  if (code === "23505") return "Something with the same id already exists on the server.";
  if (code === "42501") {
    // v15 guards (migration 015) say exactly what only the owner may do; show that.
    if (/^(Only the trip's owner|A trip's owner)/.test(message)) return `${message}.`;
    return "Not allowed: this trip belongs to a different account.";
  }
  if (code.startsWith("22")) return "The server couldn't read one of the values. Edit and save it again.";
  return message || "The server refused this change.";
}
