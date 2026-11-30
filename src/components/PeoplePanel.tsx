"use client";
import { useEffect, useState } from "react";
import { Copy, Link2, UserPlus } from "lucide-react";
import { addMembers, enableShare, removeMember, revokeShare, saveMember } from "@/lib/local/repo";
import { guestLink } from "@/lib/share/messages";
import type { LocalMember, LocalTrip } from "@/lib/local/types";
import { isValidUpiId } from "@/lib/upi";
import { Avatar, Money, Sheet, toast, useSubmit } from "./ui";

export function PeoplePanel({ trip, members, balances, pending }: {
  trip: LocalTrip; members: LocalMember[]; balances: Record<string, bigint>; pending: Set<string>;
}) {
  const [edit, setEdit] = useState<LocalMember | null | undefined>(undefined);
  const [qr, setQr] = useState<string | null>(null);
  const link = trip.shareToken && typeof window !== "undefined" ? guestLink(window.location.origin, trip.shareToken) : null;
  const shareSynced = link && !pending.has(`trip:${trip.id}`);

  useEffect(() => {
    let cancelled = false;
    if (!link) { setQr(null); return; }
    void import("qrcode").then((QR) => QR.toDataURL(link, { margin: 1, width: 220 })).then((u) => { if (!cancelled) setQr(u); }).catch(() => setQr(null));
    return () => { cancelled = true; };
  }, [link]);

  return (
    <div className="space-y-6">
      <section>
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
        <p className="mt-2 text-[12px] text-muted">People don&apos;t need the app or an account. Only you can add or change expenses.</p>
      </section>

      <section>
        <h2 className="display mb-2 text-[18px] font-bold">Share a view-only link</h2>
        {!link ? (
          <>
            <p className="mb-3 text-[14px] text-muted">Anyone with the link can see balances and pay by UPI. Each person also gets their own page with just their amount. Nobody can change anything.</p>
            <button className="btn btn-quiet w-full" onClick={() => void enableShare(trip.id)}><Link2 size={17} /> Create link</button>
          </>
        ) : (
          <div className="card p-4">
            {!shareSynced ? <p className="mb-3 rounded-lg bg-sunken p-2 text-[13px]">Saved on this device. The link starts working once this trip syncs.</p> : null}
            <p className="num mb-3 break-all text-[13px]">{link}</p>
            {qr ? <img src={qr} alt="QR code for the trip link" width={160} height={160} className="mx-auto mb-3 rounded-lg bg-white p-2" /> : null}
            <div className="grid grid-cols-2 gap-2">
              <button className="btn btn-quiet" onClick={() => { void navigator.clipboard?.writeText(link); toast("Link copied"); }}><Copy size={16} /> Copy</button>
              <a className="btn btn-primary" href={`https://wa.me/?text=${encodeURIComponent(`${trip.name}: see what you owe and pay here ${link}`)}`} target="_blank" rel="noreferrer">WhatsApp</a>
            </div>
            <button className="btn btn-ghost mt-2 w-full text-[14px]" onClick={() => { void revokeShare(trip.id); toast("Link turned off"); }}>Turn off link</button>
          </div>
        )}
      </section>

      <MemberSheet open={edit !== undefined} onClose={() => setEdit(undefined)} trip={trip} member={edit ?? null} balance={edit ? balances[edit.id] ?? 0n : 0n} existingNames={members.map((m) => m.displayName.trim().toLowerCase())} />
    </div>
  );
}

function MemberSheet({ open, onClose, trip, member, balance, existingNames }: {
  open: boolean; onClose: () => void; trip: LocalTrip; member: LocalMember | null; balance: bigint; existingNames: string[];
}) {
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
      {member && !member.isOwner && trip.shareToken ? (
        <button
          type="button"
          className="btn btn-quiet mt-4 w-full"
          onClick={() => { void navigator.clipboard?.writeText(guestLink(window.location.origin, trip.shareToken!, member.id)); toast(`${member.displayName}'s link copied`); }}
        >
          <Copy size={16} /> Copy {member.displayName}&apos;s personal link
        </button>
      ) : null}
      {member && !member.isOwner ? (
        <button
          className="btn btn-danger mt-6 w-full"
          disabled={balance !== 0n}
          onClick={() => { void removeMember(member.id).then(() => { toast(`Removed ${member.displayName}`); onClose(); }).catch((err: unknown) => toast(err instanceof Error ? err.message : "Couldn't remove them")); }}
        >
          Remove from trip
        </button>
      ) : null}
      {member && !member.isOwner && balance !== 0n ? <p className="mt-1 text-[12px] text-muted">Settle their balance first, then you can remove them.</p> : null}
    </Sheet>
  );
}
