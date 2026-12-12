"use client";
import { useEffect, useState } from "react";
import { Copy, Link2, Send, UserPlus } from "lucide-react";
import { addMembers, enableShare, removeMember, revokeShare, saveMember } from "@/lib/local/repo";
import { guestLink } from "@/lib/share/messages";
import type { LocalMember, LocalTrip } from "@/lib/local/types";
import { isValidUpiId } from "@/lib/upi";
import { Avatar, Money, Sheet, toast, useSubmit } from "./ui";
import { usePersonalKeys } from "@/lib/share/personal";
import { GuestAccessCard } from "./GuestAccess";
import { OrganisersCard, OrganisedBy } from "./Organisers";
import { CouplesCard, useAccountCouples } from "./Couples";
import { isRealOwner, useTripRole } from "./TripRole";

export function PeoplePanel({ trip, members, balances, pending }: {
  trip: LocalTrip; members: LocalMember[]; balances: Record<string, bigint>; pending: Set<string>;
}) {
  const [edit, setEdit] = useState<LocalMember | null | undefined>(undefined);
  const [qr, setQr] = useState<string | null>(null);
  const link = trip.shareToken && typeof window !== "undefined" ? guestLink(window.location.origin, trip.shareToken) : null;
  const keys = usePersonalKeys(trip.id, trip.shareToken, members.map((m) => m.id));
  const shareSynced = link && !pending.has(`trip:${trip.id}`);
  const role = useTripRole();
  const friends = members.filter((m) => !isRealOwner(m));
  // v17: couples (migration 016). Owner and organisers pair people; hidden until 016 is run.
  const couples = useAccountCouples(trip.id, role.meId, role.f8);

  useEffect(() => {
    let cancelled = false;
    if (!link) { setQr(null); return; }
    void import("qrcode").then((QR) => QR.toDataURL(link, { margin: 1, width: 220 })).then((u) => { if (!cancelled) setQr(u); }).catch(() => setQr(null));
    return () => { cancelled = true; };
  }, [link]);

  return (
    <div className="space-y-6">
      <section>
        {role.f8 && !role.isTripOwner ? <OrganisedBy members={members} /> : null}
        <ul className="card divide-y divide-[var(--border)]">
          {members.map((m) => {
            const v = balances[m.id] ?? 0n;
            return (
              <li key={m.id}>
                <button className="flex w-full items-center gap-3 px-3 py-3 text-left" onClick={() => setEdit(m)}>
                  <Avatar name={m.displayName} id={m.id} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{m.isOwner ? `${m.displayName} (you)` : m.displayName}</span>
                    <span className="block truncate text-[13px] text-muted">{m.upiId ?? "No UPI ID"}</span>
                  </span>
                  <Money minor={v < 0n ? -v : v} currency={trip.baseCurrency} className={`text-[14px] font-semibold ${v > 0n ? "text-owed" : v < 0n ? "text-owe" : "text-muted"}`} />
                </button>
              </li>
            );
          })}
        </ul>
        <button className="btn btn-quiet mt-3 w-full" onClick={() => setEdit(null)}><UserPlus size={17} /> Add people</button>
        <p className="mt-2 text-[12px] text-muted">People don&apos;t need the app or an account. {role.organisers.length > 0 ? "Only organisers can add or change expenses." : "Only you can add or change expenses."}</p>
      </section>

      {role.f8 && role.isTripOwner ? <OrganisersCard trip={trip} members={members} pending={pending} /> : null}
      {couples.data?.enabled && couples.data.couples && !couples.data.offline ? (
        <CouplesCard members={members} couples={couples.data.couples} post={couples.post} onCouples={couples.setCouples} />
      ) : null}

      <section>
        <h2 className="display mb-2 text-[18px] font-bold">Share the trip with friends</h2>
        {!link ? (
          <>
            <p className="mb-3 text-[14px] text-muted">Friends see what they owe and pay by UPI, see the plan, stays and documents, and tick off places and packing. No app or password needed. Only you can change expenses.</p>
            {role.isTripOwner ? <button className="btn btn-quiet w-full" onClick={() => void enableShare(trip.id)}><Link2 size={17} /> Create link</button> : (
              <p className="rounded-lg bg-sunken p-3 text-[13px]">Only the trip&apos;s owner can create the link.</p>
            )}
          </>
        ) : (
          <div className="card p-4">
            {!shareSynced ? <p className="mb-3 rounded-lg bg-sunken p-2 text-[13px]">Saved on this device. The link starts working once this trip syncs.</p> : null}
            <p className="num mb-3 break-all text-[13px]">{link}</p>
            {qr ? <img src={qr} alt="QR code for the trip link" width={160} height={160} className="mx-auto mb-3 rounded-lg bg-white p-2" /> : null}
            <div className="grid grid-cols-2 gap-2">
              <button className="btn btn-quiet" onClick={() => { void navigator.clipboard?.writeText(link); toast("Link copied"); }}><Copy size={16} /> Copy</button>
              <a className="btn btn-primary" href={`https://wa.me/?text=${encodeURIComponent(`${trip.name}: the plan, where we're staying, documents and what you owe. Open it, tap your name and type your date of birth. ${link}`)}`} target="_blank" rel="noreferrer">WhatsApp</a>
            </div>
            {role.isTripOwner ? <button className="btn btn-ghost mt-2 w-full text-[14px]" onClick={() => {
              if (!window.confirm("Turn off the trip link? Everyone's page stops opening and everyone is signed out. A new link (with new personal links) has to be sent to the whole group.")) return;
              void revokeShare(trip.id); toast("Link turned off");
            }}>Turn off link</button> : null}
          </div>
        )}
        {link && role.isTripOwner && friends.length > 0 ? <GuestAccessCard trip={trip} members={members} pending={pending} /> : null}
        {link && friends.length > 0 ? (
          <details className="card mt-3 p-4" aria-label="Personal links">
            <summary className="flex min-h-[32px] cursor-pointer items-center font-semibold">Personal links (optional)</summary>
            <p className="mb-2 mt-1 text-[13px] text-muted">Opens straight to that person&apos;s page with no date of birth. Links you already sent keep working. Anyone holding a link can open that person&apos;s documents, so send it only to them.</p>
            {!keys ? <p className="mb-2 rounded-lg bg-sunken p-2 text-[13px]">Connect to the internet once to add each person&apos;s private key to their link. Without it, their own documents won&apos;t open.</p> : null}
            <ul className="divide-y divide-[var(--border)]">
              {friends.map((m) => {
                const mine = guestLink(window.location.origin, trip.shareToken!, m.id, keys?.[m.id]);
                const first = m.displayName.split(/\s+/)[0];
                return (
                  <li key={m.id} className="flex items-center gap-3 py-2">
                    <Avatar name={m.displayName} id={m.id} size={28} />
                    <span className="min-w-0 flex-1 truncate">{m.displayName}</span>
                    <button className="grid size-9 place-items-center rounded-lg border border-line" aria-label={`Copy ${m.displayName}'s link`}
                      onClick={() => { void navigator.clipboard?.writeText(mine); toast(`${m.displayName}'s link copied`); }}><Copy size={15} /></button>
                    <a className="btn btn-quiet min-h-0 px-3 py-1.5 text-[13px]" aria-label={`Send ${m.displayName} their link on WhatsApp`}
                      href={`https://wa.me/?text=${encodeURIComponent(`Hi ${first}! Your page for ${trip.name}: what you owe, the plan, packing list and where we're staying. Open it once and your phone remembers you. ${mine}`)}`}
                      target="_blank" rel="noreferrer"><Send size={14} /> WhatsApp</a>
                  </li>
                );
              })}
            </ul>
          </details>
        ) : null}
      </section>

      <MemberSheet open={edit !== undefined} onClose={() => setEdit(undefined)} trip={trip} member={edit ?? null} balance={edit ? balances[edit.id] ?? 0n : 0n} existingNames={members.map((m) => m.displayName.trim().toLowerCase())} personalKey={edit ? keys?.[edit.id] ?? null : null} />
    </div>
  );
}

function MemberSheet({ open, onClose, trip, member, balance, existingNames, personalKey }: {
  open: boolean; onClose: () => void; trip: LocalTrip; member: LocalMember | null; balance: bigint; existingNames: string[]; personalKey?: string | null;
}) {
  const role = useTripRole();
  // Never the trip's owner, never yourself; an organiser is removed as organiser first.
  const organiser = !!member && role.organisers.some((o) => o.memberId === member.id);
  const removable = !!member && !isRealOwner(member) && !member.isOwner;
  const [name, setName] = useState("");
  const [upi, setUpi] = useState("");
  const [busy, submit] = useSubmit();
  useEffect(() => { if (open) { setName(member?.displayName ?? ""); setUpi(member?.upiId ?? ""); } }, [open, member]);
  const upiOk = !upi.trim() || isValidUpiId(upi);
  const many = !member && name.includes(",");
  // Each new name once, ignoring case, and never someone already in the trip.
  const names = many
    ? name.split(",").map((n) => n.trim()).filter(Boolean).filter((n, i, all) =>
        all.findIndex((x) => x.toLowerCase() === n.toLowerCase()) === i && !existingNames.includes(n.toLowerCase()))
    : [];

  const save = () => submit(async () => {
    if (many) {
      const added = await addMembers(trip.id, names);
      toast(added === 0 ? "They're already in this trip" : `Added ${added} ${added === 1 ? "person" : "people"}`);
    } else {
      await saveMember({ id: member?.id, tripId: trip.id, displayName: name, upiId: upi.trim() || null });
      toast(member ? "Saved" : `Added ${name.trim()}`);
    }
    onClose();
  });

  return (
    <Sheet open={open} onClose={onClose} title={member ? "Edit person" : "Add person"}
      footer={<button className="btn btn-primary w-full" disabled={!name.trim() || !upiOk || busy || (many && names.length === 0)} onClick={() => void save()}>{member ? "Save" : many ? (names.length === 0 ? "Already in the trip" : `Add ${names.length} ${names.length === 1 ? "person" : "people"}`) : "Add to trip"}</button>}>
      <label className="label" htmlFor="m-name">Name</label>
      <input id="m-name" className="field" autoFocus maxLength={member ? 60 : 600} value={name} onChange={(e) => setName(e.target.value)} placeholder={member ? "Bala" : "Bala, Chitra, Dev"} />
      {!member ? <p className="mt-1 text-[13px] text-muted">Adding several? Separate names with commas.</p> : null}
      {!many ? (
        <>
          <label className="label mt-4" htmlFor="m-upi">UPI ID (optional)</label>
          <input id="m-upi" className="field" value={upi} onChange={(e) => setUpi(e.target.value)} placeholder="name@okhdfcbank" autoCapitalize="off" autoCorrect="off" />
          {!upiOk ? <p className="mt-1 text-[13px] text-danger">That doesn&apos;t look like a UPI ID (name@bank).</p> : <p className="mt-1 text-[13px] text-muted">Used for one-tap UPI payments to this person.</p>}
        </>
      ) : null}
      {member && !isRealOwner(member) && trip.shareToken ? (
        <button
          type="button"
          className="btn btn-quiet mt-4 w-full"
          onClick={() => { void navigator.clipboard?.writeText(guestLink(window.location.origin, trip.shareToken!, member.id, personalKey)); toast(`${member.displayName}'s link copied`); }}
        >
          <Copy size={16} /> Copy {member.displayName}&apos;s personal link
        </button>
      ) : null}
      {member && removable ? (
        <button
          className="btn btn-danger mt-6 w-full"
          disabled={balance !== 0n || organiser}
          onClick={() => { void removeMember(member.id).then(() => { toast(`Removed ${member.displayName}`); onClose(); }).catch((err: unknown) => toast(err instanceof Error ? err.message : "Couldn't remove them")); }}
        >
          Remove from trip
        </button>
      ) : null}
      {member && removable && organiser ? <p className="mt-1 text-[12px] text-muted">They&apos;re an organiser. Remove them as an organiser first (People → Organisers).</p> : null}
      {member && removable && !organiser && balance !== 0n ? <p className="mt-1 text-[12px] text-muted">Settle their balance first, then you can remove them.</p> : null}
    </Sheet>
  );
}
