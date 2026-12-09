"use client";
import { createContext, useContext } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { getDb } from "@/lib/local/db";
import type { LocalMember } from "@/lib/local/types";
import type { Organiser } from "@/lib/organisers";

/**
 * Who the signed-in person is on the open trip (v15, F8). The default is the v14 world: you own it.
 * `f8` is true once the database has migration 015 (learnt from the pull); until then no organiser UI.
 */
export type TripRole = { userId: string | null; isTripOwner: boolean; meId: string | null; f8: boolean; organisers: Organiser[] };
export const TripRoleContext = createContext<TripRole>({ userId: null, isTripOwner: true, meId: null, f8: false, organisers: [] });
export const useTripRole = () => useContext(TripRoleContext);

/** Account id, organiser rows and whether 015 is there, from this phone's database (works offline). */
export function useAccount(): { ready: boolean; userId: string | null; organisers: Organiser[]; f8: boolean } {
  const v = useLiveQuery(async () => {
    const rows = await getDb().meta.bulkGet(["session", "organisers", "f8"]);
    return {
      userId: (rows[0]?.value as { userId?: string } | undefined)?.userId ?? null,
      organisers: (rows[1]?.value as Organiser[] | undefined) ?? [],
      f8: rows[2]?.value === true,
    };
  }, []);
  return v ? { ready: true, ...v } : { ready: false, userId: null, organisers: [], f8: false };
}

/** The real "owner of the trip" flag, whether or not members went through asViewer. */
export const isRealOwner = (m: LocalMember) => ("isTripOwner" in m ? Boolean((m as { isTripOwner: boolean }).isTripOwner) : m.isOwner);
