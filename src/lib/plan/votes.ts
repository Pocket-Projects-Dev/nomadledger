/**
 * Votes on ideas (F6). One 👍 per person per idea; the server keeps them (idea_votes), the app and
 * friends' pages show the count and who. Pure helpers.
 */
export type Votes = Record<string, string[]>; // idea id → member ids who voted, oldest first

/** Ideas with the most votes first; equal votes keep their plan order. */
export function sortByVotes<T extends { id: string; position: number }>(ideas: T[], votes: Votes): T[] {
  return [...ideas].sort((a, b) => (votes[b.id]?.length ?? 0) - (votes[a.id]?.length ?? 0) || a.position - b.position);
}

/** "You, Harish and 2 more" (first names). */
export function votersLabel(ids: string[], nameOf: (id: string) => string, max = 3): string {
  const names = ids.map(nameOf);
  if (names.length <= max) return names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0] ?? "";
  return `${names.slice(0, max).join(", ")} and ${names.length - max} more`;
}

/** A vote changed on this phone before the server answered: show it straight away. */
export function applyVote(votes: Votes, itemId: string, memberId: string, on: boolean): Votes {
  const now = (votes[itemId] ?? []).filter((x) => x !== memberId);
  return { ...votes, [itemId]: on ? [...now, memberId] : now };
}

/** Plain-JSON check of what the server sent. */
export function cleanVotes(v: unknown): Votes {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {};
  const out: Votes = {};
  for (const [k, ids] of Object.entries(v as Record<string, unknown>)) {
    if (Array.isArray(ids)) out[k] = ids.filter((x): x is string => typeof x === "string");
  }
  return out;
}
