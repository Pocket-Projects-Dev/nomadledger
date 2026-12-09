/**
 * Dates of birth as people type them on a phone, for friends' sign-in. No crypto and no browser
 * code here, so friends' pages, the owner's app and the server all read dates the same way.
 */

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * "12/03/1998", "12-3-1998", "12.03.1998", "12031998" or "1998-03-12" → "1998-03-12".
 * Day first, as people in India write it. null for anything that isn't a real past date after 1900.
 */
export function parseDob(input: string, now: Date = new Date()): string | null {
  const s = input.trim();
  let d: number, m: number, y: number;
  let hit = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (hit) { y = +hit[1]; m = +hit[2]; d = +hit[3]; }
  else if ((hit = /^(\d{1,2})\s*[/.\- ]\s*(\d{1,2})\s*[/.\- ]\s*(\d{4})$/.exec(s))) { d = +hit[1]; m = +hit[2]; y = +hit[3]; }
  else if ((hit = /^(\d{2})(\d{2})(\d{4})$/.exec(s))) { d = +hit[1]; m = +hit[2]; y = +hit[3]; }
  else return null;
  if (y < 1900 || m < 1 || m > 12 || d < 1) return null;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d > days) return null;
  const iso = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return iso > today ? null : iso;
}

/** As someone types digits: "1203" → "12/03", "12031998" → "12/03/1998". Slashes are added for them. */
export function typeDob(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 8);
  if (digits.length <= 2) return digits;
  if (digits.length <= 4) return `${digits.slice(0, 2)}/${digits.slice(2)}`;
  return `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
}

/** "1998-03-12" → "12 March 1998", so people can see the date they typed is the one they meant. */
export function dobLabel(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}
