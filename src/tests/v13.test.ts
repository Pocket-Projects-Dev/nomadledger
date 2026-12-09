import { test } from "node:test";
import assert from "node:assert/strict";
import { dobLabel, parseDob, typeDob } from "../lib/share/dob.ts";
import {
  canSee, deviceLabel, dobHash, dobKeyId, namedMembers, personalKey, resolveViewer, sessionKey, sessionMatches, setKeySecretForTests,
} from "../lib/share/keylogic.ts";
import { guestFileHref } from "../lib/plan/fileinfo.ts";

const NOW = new Date(2026, 11, 9);

test("dates of birth: typed the Indian way, day first, real dates only", () => {
  assert.equal(parseDob("12/03/1998", NOW), "1998-03-12");
  assert.equal(parseDob("12-3-1998", NOW), "1998-03-12");
  assert.equal(parseDob("1.3.1998", NOW), "1998-03-01");
  assert.equal(parseDob("12031998", NOW), "1998-03-12");
  assert.equal(parseDob(" 1998-03-12 ", NOW), "1998-03-12", "iPhone autofill gives the ISO form");
  assert.equal(parseDob("29/02/2000", NOW), "2000-02-29");
  assert.equal(parseDob("29/02/1999", NOW), null, "not a leap year");
  assert.equal(parseDob("31/04/1998", NOW), null);
  assert.equal(parseDob("12/13/1998", NOW), null, "no month 13: not read as month first");
  assert.equal(parseDob("10/12/2026", NOW), null, "the future");
  assert.equal(parseDob("09/12/2026", NOW), "2026-12-09");
  assert.equal(parseDob("01/01/1899", NOW), null);
  assert.equal(parseDob("12/03/98", NOW), null, "two-digit years are ambiguous");
  assert.equal(parseDob("", NOW), null);
  assert.equal(typeDob("1"), "1");
  assert.equal(typeDob("1203"), "12/03");
  assert.equal(typeDob("120319"), "12/03/19");
  assert.equal(typeDob("12/03/1998x9"), "12/03/1998");
  assert.equal(dobLabel("1998-03-12"), "12 March 1998");
});

test("dates of birth: stored as a keyed fingerprint, per person, tied to the server secret", () => {
  setKeySecretForTests("s1");
  const H = "cccccccc-0000-4000-8000-000000000002", D = "cccccccc-0000-4000-8000-000000000003";
  const a = dobHash(H, "1998-03-12")!;
  assert.ok(a.length >= 40 && !a.includes("1998"), "no date in the fingerprint");
  assert.equal(dobHash(H.toUpperCase(), "1998-03-12"), a);
  assert.notEqual(dobHash(D, "1998-03-12"), a, "same birthday, different people, different fingerprints");
  assert.notEqual(dobHash(H, "1998-03-13"), a);
  assert.equal(dobHash(H, "12/03/1998"), null, "only the normalised form");
  const k1 = dobKeyId()!;
  setKeySecretForTests("s2");
  assert.notEqual(dobHash(H, "1998-03-12"), a, "a new secret makes a different fingerprint");
  assert.notEqual(dobKeyId(), k1, "…and the key id says so, so the app asks for the date again");
  setKeySecretForTests("");
  assert.equal(dobHash(H, "1998-03-12"), null);
  assert.equal(dobKeyId(), null);
});

test("sign-in keys: per trip link, person and version; the owner can sign someone out everywhere", () => {
  setKeySecretForTests("test-secret");
  const T = "bbbbbbbb-0000-4000-8000-000000000001", T2 = "bbbbbbbb-0000-4000-8000-000000000002";
  const H = "cccccccc-0000-4000-8000-000000000002", D = "cccccccc-0000-4000-8000-000000000003", O = "cccccccc-0000-4000-8000-000000000001";
  const s1 = sessionKey(T, H, 1)!;
  assert.equal(s1.length, 22);
  assert.notEqual(s1, sessionKey(T, H, 2));
  assert.notEqual(s1, sessionKey(T2, H, 1), "a new share link signs everyone out");
  assert.notEqual(s1, sessionKey(T, D, 1));
  assert.equal(sessionKey(T, H, 0), null);
  assert.ok(sessionMatches(T, H, 1, s1));
  assert.ok(!sessionMatches(T, H, 2, s1), "version moved on: the old phone is signed out");
  assert.ok(!sessionMatches(T, H, null, s1), "no sign-in row (or migration 013 not run): nothing opens");

  const eta = { kind: "doc", assignee_ids: [H] };
  const v1 = (id: string) => (id === H ? 1 : null);
  const v2 = (id: string) => (id === H ? 2 : null);
  // Signed-in phone, plain trip link
  const me = resolveViewer(T, {}, `${H}.${s1}`, { versions: v1 });
  assert.deepEqual([me.memberId, me.verified, me.fromLink], [H, true, false]);
  assert.deepEqual(me.proof, { s: s1 });
  assert.ok(canSee(eta, me, O));
  // After "Sign out everywhere"
  assert.ok(!resolveViewer(T, {}, `${H}.${s1}`, { versions: v2 }).verified);
  assert.ok(!canSee(eta, resolveViewer(T, {}, `${H}.${s1}`, { versions: v2 }), O));
  // Home-screen icon: ?p=&s=
  assert.ok(resolveViewer(T, { p: H, s: s1 }, null, { versions: v1 }).verified);
  // Harish's sign-in key doesn't open Divya, from the link or the cookie
  assert.ok(!resolveViewer(T, { p: D, s: s1 }, null, { versions: () => 1 }).verified);
  assert.ok(!resolveViewer(T, { p: D }, `${H}.${s1}`, { versions: () => 1 }).verified);
  // Same person named in the link as the phone remembers: still signed in
  assert.ok(resolveViewer(T, { p: H }, `${H}.${s1}`, { versions: v1 }).verified);
  // ?p= without proof only names whose date of birth to ask for
  const ask = resolveViewer(T, { p: D }, null, { versions: v1 });
  assert.deepEqual([ask.memberId, ask.verified], [D, false]);
  // A v12 cookie with just a name: remembered, not signed in
  assert.deepEqual([resolveViewer(T, {}, H).memberId, resolveViewer(T, {}, H).verified], [H, false]);
  // Personal links (v9–v12) still work, from the link and from the cookie
  const kH = personalKey(T, H)!;
  assert.deepEqual(resolveViewer(T, { p: H, k: kH }, null).proof, { k: kH });
  assert.ok(resolveViewer(T, {}, `${H}.${kH}`).verified);
  // A key of the wrong length or a made-up one
  assert.ok(!resolveViewer(T, {}, `${H}.${s1.slice(0, 21)}`, { versions: v1 }).verified);
  assert.ok(!resolveViewer(T, {}, `${H}.AAAAAAAAAAAAAAAAAAAAAA`, { versions: v1 }).verified);
  // ignoreCookie ("Sign out" just happened)
  assert.equal(resolveViewer(T, {}, `${H}.${s1}`, { versions: v1, ignoreCookie: true }).memberId, null);
  // Which sign-in versions to look up
  assert.deepEqual(namedMembers({ p: D }, `${H.toUpperCase()}.${s1}`), [D, H]);
  assert.deepEqual(namedMembers({ p: "nope" }, "junk"), []);
  setKeySecretForTests("");
  assert.equal(sessionKey(T, H, 1), null, "no secret on the server: no sign-ins at all");
});

test("file links carry whichever proof the friend has", () => {
  const item = { id: "i1", version: 3, filePath: "t/i1/m1abc-eta.pdf" };
  assert.equal(guestFileHref("tok", item, { p: "me", s: "SSS" }), "/g/tok/file/i1?p=me&s=SSS&v=m1abc-eta.pdf");
  assert.equal(guestFileHref("tok", item, { p: "me", k: "KKK" }, true), "/g/tok/file/i1?p=me&k=KKK&v=m1abc-eta.pdf&dl=1");
});

test("the owner sees a short device name, never the full browser string", () => {
  assert.equal(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"), "iPhone · Safari");
  assert.equal(deviceLabel("Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36"), "Android · Chrome");
  assert.equal(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1"), "iPhone · Chrome");
  assert.equal(deviceLabel(null), "a browser");
  assert.ok(deviceLabel("x".repeat(500)).length <= 40);
});
