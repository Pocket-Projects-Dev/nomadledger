import { test } from "node:test";
import assert from "node:assert/strict";
import { decryptToken, encryptToken, setDriveSecretForTests } from "../lib/drive/crypto.ts";
import { DRIVE_FILE, DRIVE_READ, GoogleAuthError, authUrl, emailFromIdToken, exchangeCode, hasDriveScopes, makeState, oauthEnv, readState, redirectUri, refreshAccess, revokeToken } from "../lib/drive/oauth.ts";
import { DriveError, FOLDER, SHORTCUT, TooBigError, driveApi, folderUrl, type DriveFile } from "../lib/drive/api.ts";
import { actionKey, cardIdFor, folderFor, normalise, planSync, skipReason, titleFromName, withSuffix, type Action, type DocItem, type Mapping, type Tree, type TreeFile } from "../lib/drive/plan.ts";
import { runAction, runBatch, type ItemRow, type RunDeps } from "../lib/drive/run.ts";

setDriveSecretForTests("sb_secret_test_value_for_drive");

// ---------------------------------------------------------------- crypto + state
test("drive token: AES-GCM round trip, fresh IV each time, tamper and wrong secret are refused", () => {
  const a = encryptToken("1//refresh-token-abc");
  const b = encryptToken("1//refresh-token-abc");
  assert.notEqual(a, b);
  assert.match(a, /^v1\.[\w-]+\.[\w-]+\.[\w-]+$/);
  assert.equal(decryptToken(a), "1//refresh-token-abc");
  const parts = a.split(".");
  const flipped = parts[3].startsWith("A") ? "B" + parts[3].slice(1) : "A" + parts[3].slice(1);
  assert.throws(() => decryptToken([parts[0], parts[1], parts[2], flipped].join(".")));
  assert.throws(() => decryptToken("v0.x.y.z"));
  setDriveSecretForTests("a-different-secret");
  assert.throws(() => decryptToken(a));
  setDriveSecretForTests("sb_secret_test_value_for_drive");
  assert.equal(decryptToken(a), "1//refresh-token-abc");
});

test("oauth state: signed, bound to the nonce cookie, expires after 10 minutes", () => {
  const trip = "aaaaaaaa-0000-4000-8000-000000000001";
  const now = 1_800_000_000_000;
  const s = makeState(trip, "nonce-1", now);
  assert.deepEqual(readState(s, "nonce-1", now + 1000), { tripId: trip });
  assert.equal(readState(s, "nonce-2", now), null, "another browser's nonce");
  assert.equal(readState(s, null, now), null, "no cookie");
  assert.equal(readState(s, "nonce-1", now + 11 * 60 * 1000), null, "expired");
  const [body, sig] = s.split(".");
  const forged = Buffer.from(JSON.stringify({ t: "bbbbbbbb-0000-4000-8000-000000000002", n: "nonce-1", e: now + 60000 })).toString("base64url");
  assert.equal(readState(`${forged}.${sig}`, "nonce-1", now), null, "body swapped");
  assert.equal(readState(`${body}.x${sig.slice(1)}`, "nonce-1", now), null, "signature changed");
  assert.equal(readState(makeState("not-a-uuid", "n", now), "n", now), null);
});

test("oauth: settings need all three secrets; consent URL asks for offline access and both Drive scopes", () => {
  assert.equal(oauthEnv({ GOOGLE_OAUTH_CLIENT_ID: "id", GOOGLE_OAUTH_CLIENT_SECRET: "s" }), null);
  assert.equal(oauthEnv({ GOOGLE_OAUTH_CLIENT_ID: "id", SUPABASE_SECRET_KEY: "k" }), null);
  assert.deepEqual(oauthEnv({ GOOGLE_OAUTH_CLIENT_ID: " id ", GOOGLE_OAUTH_CLIENT_SECRET: "s", SUPABASE_SECRET_KEY: "k" }), { clientId: "id", clientSecret: "s" });
  assert.equal(redirectUri("https://nomadledger.example/"), "https://nomadledger.example/api/drive/callback");
  const u = new URL(authUrl({ clientId: "cid", clientSecret: "x" }, "https://www.example.com", "st", "k@gmail.com"));
  assert.equal(u.origin + u.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(u.searchParams.get("access_type"), "offline");
  assert.equal(u.searchParams.get("prompt"), "consent");
  assert.equal(u.searchParams.get("include_granted_scopes"), "true");
  assert.equal(u.searchParams.get("redirect_uri"), "https://www.example.com/api/drive/callback");
  assert.equal(u.searchParams.get("login_hint"), "k@gmail.com");
  assert.deepEqual(u.searchParams.get("scope")!.split(" ").sort(), ["email", "openid", DRIVE_FILE, DRIVE_READ].sort());
  assert.equal(u.searchParams.has("client_secret"), false);
});

type Call = { url: string; init: RequestInit };
function fakeFetch(handler: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const f = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = String(input);
    calls.push({ url, init });
    return handler(url, init);
  }) as typeof fetch;
  return { f, calls };
}
const jsonRes = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const idToken = (claims: object) => `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.y`;

test("oauth: code exchange keeps the refresh token and email; refuses unticked Drive boxes", async () => {
  const env = { clientId: "cid", clientSecret: "secret" };
  const ok = fakeFetch(() => jsonRes({ access_token: "at", refresh_token: "rt", id_token: idToken({ email: "kaarthik@gmail.com" }), scope: `openid ${DRIVE_READ} ${DRIVE_FILE} email` }));
  assert.deepEqual(await exchangeCode(env, "https://x.app", "code-1", ok.f), { refreshToken: "rt", accessToken: "at", email: "kaarthik@gmail.com" });
  const sent = new URLSearchParams(String(ok.calls[0].init.body));
  assert.equal(sent.get("grant_type"), "authorization_code");
  assert.equal(sent.get("redirect_uri"), "https://x.app/api/drive/callback");
  assert.equal(sent.get("client_secret"), "secret");

  const partial = fakeFetch(() => jsonRes({ access_token: "at", refresh_token: "rt", scope: `openid ${DRIVE_FILE}` }));
  await assert.rejects(exchangeCode(env, "https://x.app", "c", partial.f), (e: unknown) => e instanceof GoogleAuthError && e.kind === "scopes");
  const noRefresh = fakeFetch(() => jsonRes({ access_token: "at", scope: `${DRIVE_READ} ${DRIVE_FILE}` }));
  await assert.rejects(exchangeCode(env, "https://x.app", "c", noRefresh.f), GoogleAuthError);
  const mismatch = fakeFetch(() => jsonRes({ error: "redirect_uri_mismatch" }, 400));
  await assert.rejects(exchangeCode(env, "https://x.app", "c", mismatch.f), (e: unknown) => e instanceof GoogleAuthError && e.kind === "config");

  assert.equal(hasDriveScopes(`${DRIVE_FILE} ${DRIVE_READ}`), true);
  assert.equal(hasDriveScopes(undefined), false);
  assert.equal(emailFromIdToken("garbage"), null);
});

test("oauth: refresh; invalid_grant means reconnect; revoke is best effort", async () => {
  const env = { clientId: "cid", clientSecret: "secret" };
  const ok = fakeFetch(() => jsonRes({ access_token: "fresh" }));
  assert.deepEqual(await refreshAccess(env, "rt", ok.f), { accessToken: "fresh", newRefreshToken: null });
  assert.equal(new URLSearchParams(String(ok.calls[0].init.body)).get("grant_type"), "refresh_token");
  const rotated = fakeFetch(() => jsonRes({ access_token: "fresh", refresh_token: "rt2" }));
  assert.equal((await refreshAccess(env, "rt", rotated.f)).newRefreshToken, "rt2");
  const gone = fakeFetch(() => jsonRes({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, 400));
  await assert.rejects(refreshAccess(env, "rt", gone.f), (e: unknown) => e instanceof GoogleAuthError && e.kind === "reconnect");
  assert.equal(await revokeToken("rt", fakeFetch(() => new Response("", { status: 200 })).f), true);
  assert.equal(await revokeToken("rt", fakeFetch(() => new Response("", { status: 400 })).f), true, "already revoked is fine");
  assert.equal(await revokeToken("rt", (async () => { throw new TypeError("offline"); }) as typeof fetch), false);
});

// ---------------------------------------------------------------- Drive REST
test("drive api: lists every page of a folder, binned files excluded, with the fields sync needs", async () => {
  const { f, calls } = fakeFetch((url) => {
    const p = new URL(url).searchParams;
    return p.get("pageToken") ? jsonRes({ files: [{ id: "2", name: "b.pdf", mimeType: "application/pdf" }] }) : jsonRes({ files: [{ id: "1", name: "a.pdf", mimeType: "application/pdf" }], nextPageToken: "next" });
  });
  const files = await driveApi("tok", f).listChildren("FOLDER'1");
  assert.deepEqual(files.map((x) => x.id), ["1", "2"]);
  const p = new URL(calls[0].url).searchParams;
  assert.equal(p.get("q"), "'FOLDER\\'1' in parents and trashed = false");
  assert.match(p.get("fields")!, /md5Checksum/);
  assert.match(p.get("fields")!, /appProperties/);
  assert.equal((calls[0].init.headers as Record<string, string>).authorization, "Bearer tok");
  assert.equal(new URL(calls[1].url).searchParams.get("pageToken"), "next");

  const tagged = fakeFetch(() => jsonRes({ files: [] }));
  await driveApi("t", tagged.f).findTagged({ nlTrip: "trip-1", nlRole: "root" });
  const q = new URL(tagged.calls[0].url).searchParams.get("q")!;
  assert.match(q, /mimeType = 'application\/vnd\.google-apps\.folder'/);
  assert.match(q, /appProperties has \{ key='nlTrip' and value='trip-1' \}/);
  assert.match(q, /trashed = false/);
});

test("drive api: downloads stop at 4 MB, with or without a length header", async () => {
  const big = fakeFetch(() => new Response("x", { headers: { "content-length": String(5 * 1024 * 1024) } }));
  await assert.rejects(driveApi("t", big.f).download("f"), TooBigError);
  const chunk = new Uint8Array(1024 * 1024);
  const stream = new ReadableStream<Uint8Array>({ start(c) { for (let i = 0; i < 5; i++) c.enqueue(chunk); c.close(); } });
  const streamed = fakeFetch(() => new Response(stream));
  await assert.rejects(driveApi("t", streamed.f).exportPdf("doc"), TooBigError);
  assert.match(streamed.calls[0].url, /\/files\/doc\/export\?mimeType=application%2Fpdf$/);
  const small = fakeFetch(() => new Response(new Uint8Array([1, 2, 3])));
  assert.deepEqual([...(await driveApi("t", small.f).download("f1"))], [1, 2, 3]);
  assert.match(small.calls[0].url, /\/files\/f1\?alt=media$/);
});

test("drive api: multipart upload carries folder, tags and bytes; update replaces content; errors explain themselves", async () => {
  const up = fakeFetch(() => jsonRes({ id: "new", name: "a.pdf", mimeType: "application/pdf", md5Checksum: "m" }));
  const out = await driveApi("t", up.f).upload({ name: "a.pdf", mimeType: "application/pdf", parentId: "P", appProperties: { nlTrip: "T", nlItem: "I" } }, new Uint8Array([37, 80, 68, 70]));
  assert.equal(out.id, "new");
  assert.match(up.calls[0].url, /upload\/drive\/v3\/files\?uploadType=multipart/);
  const ct = (up.calls[0].init.headers as Record<string, string>)["content-type"];
  const boundary = /boundary=(\S+)/.exec(ct)![1];
  const body = Buffer.from(up.calls[0].init.body as Uint8Array).toString("latin1");
  assert.ok(body.startsWith(`--${boundary}\r\n`));
  assert.ok(body.endsWith(`--${boundary}--`));
  assert.match(body, /"parents":\["P"\]/);
  assert.match(body, /"appProperties":\{"nlTrip":"T","nlItem":"I"\}/);
  assert.match(body, /content-type: application\/pdf\r\n\r\n%PDF/);

  const patch = fakeFetch(() => jsonRes({ id: "f", md5Checksum: "m2" }));
  await driveApi("t", patch.f).updateMedia("f", new Uint8Array([1]), "image/png");
  assert.equal(patch.calls[0].init.method, "PATCH");
  assert.match(patch.calls[0].url, /upload\/drive\/v3\/files\/f\?uploadType=media/);

  const off = fakeFetch(() => jsonRes({ error: { code: 403, message: "Google Drive API has not been used in project 1 before or it is disabled.", errors: [{ reason: "accessNotConfigured" }] } }, 403));
  await assert.rejects(driveApi("t", off.f).listChildren("x"), (e: unknown) => e instanceof DriveError && e.reason === "accessNotConfigured" && /Enable/.test(e.message));
  assert.equal(await driveApi("t", fakeFetch(() => jsonRes({ error: { code: 404 } }, 404)).f).get("gone"), null);
  const folder = fakeFetch(() => jsonRes({ id: "F", name: "Everyone", mimeType: FOLDER }));
  await driveApi("t", folder.f).createFolder("Everyone", "R", { nlTrip: "T", nlRole: "everyone" });
  assert.deepEqual(JSON.parse(String(folder.calls[0].init.body)), { name: "Everyone", mimeType: FOLDER, parents: ["R"], appProperties: { nlTrip: "T", nlRole: "everyone" } });
  assert.equal(folderUrl("abc"), "https://drive.google.com/drive/folders/abc");
});

// ---------------------------------------------------------------- the sync plan
const TRIP = "aaaaaaaa-0000-4000-8000-000000000001";
const K = "bbbbbbbb-0000-4000-8000-00000000000a"; // Kaarthik, owner
const H = "bbbbbbbb-0000-4000-8000-00000000000b"; // Harish
const M = "bbbbbbbb-0000-4000-8000-00000000000c"; // Malavikaa
const members = [{ id: K, displayName: "Kaarthik", isOwner: true }, { id: H, displayName: "Harish", isOwner: false }, { id: M, displayName: "Malavikaa", isOwner: false }];
const folders = { rootId: "ROOT", everyoneId: "EVERY", memberFolders: { [K]: "FK", [H]: "FH", [M]: "FM" } };

let n = 0;
function file(name: string, place: TreeFile["place"], extra: Partial<DriveFile> = {}): TreeFile {
  n++;
  return { id: extra.id ?? `D${n}`, name, mimeType: "application/pdf", md5Checksum: `md5-${n}`, modifiedTime: `2026-12-08T10:00:${String(n % 60).padStart(2, "0")}Z`, size: "1000", ...extra, place };
}
const top = { kind: "top" } as const;
const everyone = { kind: "everyone" } as const;
const person = (memberId: string) => ({ kind: "member", memberId }) as const;
function doc(id: string, title: string, extra: Partial<DocItem> = {}): DocItem {
  return { id, title, assigneeIds: [], filePath: null, fileName: null, fileType: null, fileSize: null, ...extra };
}
const tree = (files: TreeFile[]): Tree => ({ ...folders, files });
const plan = (files: TreeFile[], docs: DocItem[] = [], mappings: Mapping[] = []) => planSync({ tripId: TRIP, tree: tree(files), members, docs, mappings });
const map = (f: DriveFile, itemId: string | null, itemFilePath: string | null, origin: Mapping["origin"] = "drive"): Mapping =>
  ({ driveFileId: f.id, itemId, driveMd5: f.md5Checksum ?? null, driveModified: f.modifiedTime ?? null, itemFilePath, origin });

const ACKO = "cccccccc-0000-4000-8000-000000000001";
const ETA = "cccccccc-0000-4000-8000-000000000002";
const insured8 = [K, H, M, "dddddddd-0000-4000-8000-000000000004", "dddddddd-0000-4000-8000-000000000005", "dddddddd-0000-4000-8000-000000000006", "dddddddd-0000-4000-8000-000000000007", "dddddddd-0000-4000-8000-000000000008"];

test("plan: Drive → app, the folder decides who can open the new card", () => {
  const e = file("Hotel list.pdf", everyone);
  const h = file("ETA_Harish.pdf", person(H));
  const t = file("Flight tickets.pdf", top);
  const own = file("My notes.pdf", person(K));
  const { actions, skips } = plan([e, h, t, own]);
  assert.deepEqual(skips, []);
  assert.deepEqual(actions.map((a) => a.type === "create" && [a.title, a.assigneeIds]), [
    ["Hotel list", []],
    ["ETA_Harish", [H]],
    ["Flight tickets", [K]],
    ["My notes", [K]],
  ]);
  const first = actions[0] as Extract<Action, { type: "create" }>;
  assert.equal(first.itemId, cardIdFor(TRIP, e.id), "same Drive file → same card id, so two syncs can't double it");
  assert.notEqual(cardIdFor(TRIP, e.id), cardIdFor("aaaaaaaa-0000-4000-8000-000000000999", e.id));
});

test("plan: a top-level file named like a card attaches to it and keeps its lock (Acko, only the 8 insured)", () => {
  const acko = doc(ACKO, "Acko policy (PDF)", { assigneeIds: insured8 });
  const f = file("acko POLICY - pdf.PDF", top);
  const { actions } = plan([f], [acko, doc(ETA, "Sri Lanka ETA (visa)")]);
  assert.equal(actions.length, 1);
  const a = actions[0] as Extract<Action, { type: "attach" }>;
  assert.equal(a.type, "attach");
  assert.equal(a.itemId, ACKO);
  assert.equal(a.appCopy, false);
  // Card already has a file from the app: Drive wins, the app's copy goes to the top folder (several people → not a shared folder).
  const withFile = doc(ACKO, "Acko policy (PDF)", { assigneeIds: insured8, filePath: `${TRIP}/${ACKO}/x-acko.pdf`, fileName: "acko.pdf", fileType: "application/pdf", fileSize: 9 });
  const b = plan([f], [withFile]).actions[0] as Extract<Action, { type: "attach" }>;
  assert.equal(b.type, "attach");
  assert.equal(b.appCopy, true);
  assert.equal(b.copyParentId, "ROOT");
  assert.equal(plan([f], [withFile]).actions.length, 1, "and the app's file isn't also uploaded separately");
});

test("plan: name matching only for the top folder; ambiguous or already-synced cards don't match", () => {
  // A friend can't attach to an everyone card by naming their file like it.
  const sneaky = file("Sri Lanka ETA (visa).pdf", person(H));
  const a = plan([sneaky], [doc(ETA, "Sri Lanka ETA (visa)")]).actions[0];
  assert.equal(a.type, "create");
  assert.deepEqual((a as Extract<Action, { type: "create" }>).assigneeIds, [H]);
  // Two cards with the same title: owner-only new card instead of guessing.
  const twin = file("Visa.pdf", top);
  const two = plan([twin], [doc("cccccccc-0000-4000-8000-0000000000a1", "Visa"), doc("cccccccc-0000-4000-8000-0000000000a2", "visa")]).actions[0];
  assert.equal(two.type, "create");
  assert.deepEqual((two as Extract<Action, { type: "create" }>).assigneeIds, [K]);
  // A card already synced with another Drive file isn't taken over.
  const other = file("Visa.pdf", top);
  const card = doc("cccccccc-0000-4000-8000-0000000000a3", "Visa", { filePath: "p", fileName: "v.pdf", fileType: "application/pdf", fileSize: 1 });
  const r = plan([twin, other], [card], [map(other, card.id, "p")]).actions;
  assert.deepEqual(r.map((x) => x.type), ["create"]);
});

test("plan: changes in Drive replace the card's file; unchanged files do nothing; Google Docs use modified time", () => {
  const f = file("Itinerary.pdf", everyone);
  const card = doc(cardIdFor(TRIP, f.id), "Itinerary", { filePath: "p1", fileName: "Itinerary.pdf", fileType: "application/pdf", fileSize: 5 });
  assert.deepEqual(plan([f], [card], [map(f, card.id, "p1")]).actions, []);
  const changed = { ...f, md5Checksum: "new-md5", modifiedTime: "2026-12-09T00:00:00Z" };
  const a = plan([changed], [card], [map(f, card.id, "p1")]).actions;
  assert.deepEqual(a.map((x) => [x.type, (x as { appCopy?: boolean }).appCopy]), [["refresh", false]]);
  // Renaming changes the modified time but not the content: no change.
  const renamed = { ...f, name: "Plan.pdf", modifiedTime: "2026-12-10T00:00:00Z" };
  assert.deepEqual(plan([renamed], [card], [map(f, card.id, "p1")]).actions, []);

  const gdoc = file("Packing tips", everyone, { mimeType: "application/vnd.google-apps.document", md5Checksum: undefined, size: undefined });
  const gcard = doc(cardIdFor(TRIP, gdoc.id), "Packing tips", { filePath: "g1", fileName: "Packing tips.pdf", fileType: "application/pdf", fileSize: 5 });
  assert.deepEqual(plan([gdoc], [gcard], [map(gdoc, gcard.id, "g1")]).actions, []);
  assert.equal(plan([{ ...gdoc, modifiedTime: "2026-12-11T00:00:00Z" }], [gcard], [map(gdoc, gcard.id, "g1")]).actions[0].type, "refresh");
  assert.equal(plan([gdoc]).actions[0].type, "create", "a new Google Doc becomes a PDF card");
});

test("plan: deletes never propagate, either way", () => {
  const f = file("Tickets.pdf", everyone);
  const card = doc(cardIdFor(TRIP, f.id), "Tickets", { filePath: "p1", fileName: "Tickets.pdf", fileType: "application/pdf", fileSize: 5 });
  // Binned in Drive (not listed any more): card untouched.
  assert.deepEqual(plan([], [card], [map(f, card.id, "p1")]).actions, []);
  // Card removed in the app (not among live docs), file still in Drive and even changed: nothing.
  assert.deepEqual(plan([{ ...f, md5Checksum: "changed" }], [], [map(f, card.id, "p1")]).actions, []);
  // File removed from the card in the app: nothing deleted in Drive.
  assert.deepEqual(plan([f], [{ ...card, filePath: null, fileName: null }], [map(f, card.id, "p1")]).actions, []);
  // An "(app copy)" the app uploaded (no card): ignored even if edited.
  const copy = file("Tickets (app copy).pdf", everyone);
  assert.deepEqual(plan([{ ...copy, md5Checksum: "edited" }], [], [map(copy, null, null, "app")]).actions, []);
});

test("plan: app → Drive. New files go to the folder matching who can open them", () => {
  const withFile = (id: string, assigneeIds: string[]) => doc(id, `Doc ${id.slice(-1)}`, { assigneeIds, filePath: `${TRIP}/${id}/x-f.pdf`, fileName: `f${id.slice(-1)}.pdf`, fileType: "application/pdf", fileSize: 10 });
  const docs = [
    withFile("cccccccc-0000-4000-8000-000000000011", []),
    withFile("cccccccc-0000-4000-8000-000000000012", [H]),
    withFile("cccccccc-0000-4000-8000-000000000013", [K]),
    withFile("cccccccc-0000-4000-8000-000000000014", [H, M]),
    withFile("cccccccc-0000-4000-8000-000000000015", ["dddddddd-0000-4000-8000-0000000000ff"]), // someone removed from the trip
    doc("cccccccc-0000-4000-8000-000000000016", "Emergency numbers"), // no file: nothing to send
  ];
  const { actions } = plan([], docs);
  assert.deepEqual(actions.map((a) => a.type === "upload" && [a.parentId, a.name, a.replaces]), [
    ["EVERY", "f1.pdf", null],
    ["FH", "f2.pdf", null],
    ["ROOT", "f3.pdf", null],
    ["ROOT", "f4.pdf", null],
    ["ROOT", "f5.pdf", null],
  ]);
  assert.deepEqual(folderFor({ assigneeIds: [M] }, K, folders), { place: { kind: "member", memberId: M }, parentId: "FM" });
});

test("plan: a file replaced in the app updates Drive: in place if the app made it, else a new '(from app)' file", () => {
  const ours = file("f.pdf", person(H));
  const card = doc("cccccccc-0000-4000-8000-000000000021", "ETA · Harish", { assigneeIds: [H], filePath: "p2", fileName: "eta.pdf", fileType: "application/pdf", fileSize: 3 });
  const a = plan([ours], [card], [map(ours, card.id, "p1", "app")]).actions;
  assert.deepEqual(a.map((x) => x.type === "update" && [x.driveFileId, x.parentId]), [[ours.id, "FH"]]);

  const friends = file("eta.pdf", person(H));
  const b = plan([friends], [card], [map(friends, card.id, "p1", "drive")]).actions[0] as Extract<Action, { type: "upload" }>;
  assert.deepEqual([b.type, b.parentId, b.name, b.replaces], ["upload", "FH", "eta (from app).pdf", friends.id]);

  // The card was re-locked to someone else in the app: never write it into Harish's shared folder.
  const moved = { ...card, assigneeIds: [M] };
  const c = plan([ours], [moved], [map(ours, card.id, "p1", "app")]).actions[0] as Extract<Action, { type: "upload" }>;
  assert.deepEqual([c.type, c.parentId, c.replaces], ["upload", "FM", ours.id]);

  // The Drive file was binned, then the file changed in the app: it goes to Drive as a new file.
  const d = plan([], [card], [map(ours, card.id, "p1", "app")]).actions[0] as Extract<Action, { type: "upload" }>;
  assert.deepEqual([d.type, d.parentId, d.name, d.replaces], ["upload", "FH", "eta.pdf", ours.id]);
});

test("plan: both sides changed → Drive wins, the app's version kept as a copy", () => {
  const f = file("Plan.pdf", everyone);
  const card = doc("cccccccc-0000-4000-8000-000000000031", "Plan", { filePath: "p-new", fileName: "Plan.pdf", fileType: "application/pdf", fileSize: 3 });
  const a = plan([{ ...f, md5Checksum: "drive-new" }], [card], [map(f, card.id, "p-old")]).actions;
  assert.equal(a.length, 1);
  const r = a[0] as Extract<Action, { type: "refresh" }>;
  assert.deepEqual([r.type, r.appCopy, r.copyParentId, r.origin], ["refresh", true, "EVERY", "drive"]);
  // App removed its file while Drive changed: Drive's version comes back, nothing to keep.
  const gone = plan([{ ...f, md5Checksum: "drive-new" }], [{ ...card, filePath: null }], [map(f, card.id, "p-old")]).actions[0] as Extract<Action, { type: "refresh" }>;
  assert.equal(gone.appCopy, false);
});

test("plan: skipped with a reason — too big, wrong type, folders, shortcuts, unexportable Google files", () => {
  const files = [
    file("Huge scan.pdf", everyone, { size: String(5 * 1024 * 1024) }),
    file("Notes.docx", everyone, { mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }),
    file("Photos", person(H), { mimeType: FOLDER }),
    file("Link to ETA", top, { mimeType: SHORTCUT }),
    file("RSVP", everyone, { mimeType: "application/vnd.google-apps.form" }),
    file("blank.pdf", everyone, { size: "0" }),
    file("IMG_0001.HEIC", person(M), { mimeType: "image/heif" }),
  ];
  const { actions, skips } = plan(files);
  assert.deepEqual(skips.map((s) => s.name), ["Huge scan.pdf", "Notes.docx", "Photos", "Link to ETA", "RSVP", "blank.pdf"]);
  assert.match(skips[0].reason, /4 MB/);
  assert.match(skips[1].reason, /PDFs and photos/);
  assert.equal(actions.length, 1, "an iPhone HEIC photo is fine");
  assert.equal(skipReason({ id: "x", name: "a.png", mimeType: "image/png", size: "10" }), null);
  // A synced file that grows past 4 MB in Drive: skipped, the card keeps its current file.
  const f = file("Map.pdf", everyone);
  const card = doc("cccccccc-0000-4000-8000-000000000041", "Map", { filePath: "p1", fileName: "Map.pdf", fileType: "application/pdf", fileSize: 1 });
  const r = plan([{ ...f, md5Checksum: "bigger", size: String(6 * 1024 * 1024) }], [card], [map(f, card.id, "p1")]);
  assert.deepEqual([r.actions.length, r.skips.length], [0, 1]);
});

test("plan: a file the app uploaded earlier is recognised by its tag, not duplicated", () => {
  const card = doc("cccccccc-0000-4000-8000-000000000051", "Hotel", { filePath: "p1", fileName: "hotel.pdf", fileType: "application/pdf", fileSize: 1 });
  const tagged = file("hotel.pdf", everyone, { appProperties: { nlTrip: TRIP, nlItem: card.id } });
  assert.deepEqual(plan([tagged], [card]).actions.map((a) => [a.type, (a as { itemId: string }).itemId]), [["link", card.id]]);
  const otherTrip = file("hotel.pdf", everyone, { appProperties: { nlTrip: "another-trip", nlItem: card.id } });
  assert.deepEqual(plan([otherTrip], [card]).actions.map((a) => a.type), ["create", "upload"]);
});

test("plan: Drive → app runs before app → Drive, and keys are stable", () => {
  const card = doc("cccccccc-0000-4000-8000-000000000061", "Local", { filePath: "p", fileName: "l.pdf", fileType: "application/pdf", fileSize: 1 });
  const { actions } = plan([file("Remote.pdf", everyone, { id: "R1" })], [card]);
  assert.deepEqual(actions.map((a) => a.type), ["create", "upload"]);
  assert.deepEqual(actions.map(actionKey), ["create:R1", `upload:${card.id}`]);
  const noOwner = planSync({ tripId: TRIP, tree: tree([file("x.pdf", top)]), members: members.filter((m) => !m.isOwner), docs: [], mappings: [] });
  assert.equal(noOwner.skips.length, 1);
});

test("plan helpers: titles, suffixes, normalising", () => {
  assert.equal(titleFromName("Acko policy (PDF).pdf"), "Acko policy (PDF)");
  assert.equal(titleFromName("Packing tips"), "Packing tips");
  assert.equal(titleFromName("a.b.c.jpeg"), "a.b.c");
  assert.equal(titleFromName(".pdf"), "Document");
  assert.equal(titleFromName("x".repeat(300) + ".pdf").length, 120);
  assert.equal(withSuffix("Acko.pdf", " (app copy)"), "Acko (app copy).pdf");
  assert.equal(withSuffix("Notes", " (from app)"), "Notes (from app)");
  assert.equal(normalise("  Acko  Policy (PDF) "), "acko policy pdf");
  assert.equal(normalise("Café-Menu"), normalise("cafe menu"));
});

// ---------------------------------------------------------------- carrying it out
function row(id: string, extra: Partial<ItemRow> = {}): ItemRow {
  return { id, kind: "doc", parentId: null, area: null, title: "Card", note: "Keep this note", url: null, startsOn: null, endsOn: null, scope: null,
    assigneeIds: [], position: 4, lat: null, lng: null, filePath: null, fileName: null, fileType: null, fileSize: null, version: 3, deleted: false, ...extra };
}

function fakeDeps(rows: Record<string, ItemRow>, opts: { conflictOnce?: boolean; driveFiles?: Record<string, Uint8Array> } = {}) {
  const log: string[] = [];
  const ops: Array<Record<string, unknown>> = [];
  const mappings: Array<Record<string, unknown>> = [];
  const uploads: Array<{ meta: Record<string, unknown>; bytes: Uint8Array }> = [];
  const stored: Record<string, Uint8Array> = { "stored/app-file.pdf": new Uint8Array([9, 9]) };
  let conflict = !!opts.conflictOnce;
  let t = 1_000;
  let pos = 10;
  const deps: RunDeps = {
    tripId: TRIP,
    drive: {
      async download(id) {
        const b = opts.driveFiles?.[id];
        if (!b) throw new DriveError("gone", 404);
        if (b.byteLength > 4 * 1024 * 1024) throw new TooBigError("Over 4 MB");
        return b;
      },
      async exportPdf() { return new Uint8Array([37, 80, 68, 70]); },
      async upload(meta, bytes) { uploads.push({ meta, bytes }); log.push(`drive.upload ${meta.name}`); return { id: `up${uploads.length}`, name: meta.name, mimeType: meta.mimeType, md5Checksum: `umd5${uploads.length}`, modifiedTime: "2026-12-09T00:00:00Z" }; },
      async updateMedia(id) {
        if (id === "gone-file") throw new DriveError("not found", 404);
        log.push(`drive.update ${id}`);
        return { id, name: "x", mimeType: "application/pdf", md5Checksum: "updated-md5" };
      },
    },
    storage: {
      async download(path) { const b = stored[path]; if (!b) throw new Error("no such file"); return b; },
      async upload(path, bytes) { stored[path] = bytes; log.push(`storage.upload ${path}`); },
    },
    async getItem(id) { return rows[id] ? { ...rows[id] } : null; },
    async applyOp(op) {
      ops.push(op);
      const id = String(op.entityId);
      const cur = rows[id];
      if (conflict && cur) { conflict = false; cur.version++; return { status: "conflict" }; }
      if (!cur && op.baseVersion === 0) { rows[id] = row(id, { ...(op.data as object), version: 1 } as Partial<ItemRow>); return { status: "applied", version: 1 }; }
      if (cur && cur.version === op.baseVersion) { Object.assign(cur, op.data, { version: cur.version + 1 }); return { status: "applied", version: cur.version }; }
      return { status: "conflict" };
    },
    async saveMapping(m) { mappings.push(m); },
    async detach(id) { log.push(`detach ${id}`); },
    nextPosition: () => pos++,
    now: () => (t += 1000),
  };
  return { deps, log, ops, mappings, uploads, stored };
}

test("run: a new Drive file becomes a card through the plan op, its file in trip-files at <trip>/<item>/", async () => {
  const f = file("ETA Harish.pdf", person(H), { id: "DRV1" });
  const itemId = cardIdFor(TRIP, f.id);
  const { deps, ops, mappings, log } = fakeDeps({}, { driveFiles: { DRV1: new Uint8Array([37, 80, 68, 70, 1]) } });
  assert.equal(await runAction({ type: "create", file: f, itemId, title: "ETA Harish", assigneeIds: [H] }, deps), "added");
  const op = ops[0] as { entity: string; entityId: string; baseVersion: number; data: Record<string, unknown> };
  assert.deepEqual([op.entity, op.entityId, op.baseVersion], ["planitem", itemId, 0]);
  assert.deepEqual([op.data.kind, op.data.title, op.data.assigneeIds, op.data.position, op.data.fileType, op.data.fileSize], ["doc", "ETA Harish", [H], 10, "application/pdf", 5]);
  assert.match(String(op.data.filePath), new RegExp(`^${TRIP}/${itemId}/[0-9a-z]+-ETA-Harish\\.pdf$`));
  assert.ok(log[0].startsWith("storage.upload "), "the file is stored before the card points at it");
  assert.deepEqual([mappings[0].driveFileId, mappings[0].itemId, mappings[0].driveMd5, mappings[0].itemFilePath, mappings[0].origin], ["DRV1", itemId, f.md5Checksum, op.data.filePath, "drive"]);
});

test("run: a half-finished earlier sync (card exists, map lost) is repaired, not duplicated", async () => {
  const f = file("Tickets.pdf", everyone, { id: "DRV2" });
  const itemId = cardIdFor(TRIP, f.id);
  const { deps, mappings } = fakeDeps({ [itemId]: row(itemId, { version: 1, filePath: "existing/path.pdf" }) }, { driveFiles: { DRV2: new Uint8Array([1]) } });
  assert.equal(await runAction({ type: "create", file: f, itemId, title: "Tickets", assigneeIds: [] }, deps), null);
  assert.deepEqual([mappings[0].itemId, mappings[0].itemFilePath], [itemId, "existing/path.pdf"]);
});

test("run: Drive wins a conflict — app copy uploaded first, then the card's file replaced, note and lock kept", async () => {
  const id = "cccccccc-0000-4000-8000-000000000071";
  const rows = { [id]: row(id, { title: "Acko policy (PDF)", assigneeIds: insured8, filePath: "stored/app-file.pdf", fileName: "acko.pdf", fileType: "application/pdf", fileSize: 2 }) };
  const f = file("Acko policy (PDF).pdf", top, { id: "DRV3" });
  const { deps, ops, mappings, uploads, log } = fakeDeps(rows, { driveFiles: { DRV3: new Uint8Array([1, 2, 3]) }, conflictOnce: true });
  assert.equal(await runAction({ type: "refresh", file: f, itemId: id, appCopy: true, copyParentId: "ROOT", origin: "drive" }, deps), "updated");
  assert.equal(log[0], "drive.upload acko (app copy).pdf");
  assert.deepEqual(uploads[0].meta.parentId, "ROOT");
  assert.deepEqual(uploads[0].meta.appProperties, { nlTrip: TRIP, nlCopyOf: id });
  assert.deepEqual([mappings[0].itemId, mappings[0].origin], [null, "app"], "the copy is remembered and ignored later");
  assert.equal(ops.length, 2, "a phone changed the card meanwhile: re-read once and retry");
  const last = ops[1] as { baseVersion: number; data: Record<string, unknown> };
  assert.equal(last.baseVersion, 4);
  assert.deepEqual([last.data.note, last.data.assigneeIds, last.data.title, last.data.fileSize], ["Keep this note", insured8, "Acko policy (PDF)", 3]);
  assert.equal(mappings[1].itemId, id);
});

test("run: Google Docs arrive as PDFs; oversized and unreadable files are skipped with a reason", async () => {
  const gdoc = file("Packing tips", everyone, { id: "G1", mimeType: "application/vnd.google-apps.document", md5Checksum: undefined, size: undefined });
  const big = file("Scan.pdf", everyone, { id: "BIG", size: undefined });
  const gone = file("Gone.pdf", everyone, { id: "GONE" });
  const { deps, ops } = fakeDeps({}, { driveFiles: { BIG: new Uint8Array(4 * 1024 * 1024 + 1) } });
  const actions: Action[] = [gdoc, big, gone].map((x) => ({ type: "create", file: x, itemId: cardIdFor(TRIP, x.id), title: titleFromName(x.name), assigneeIds: [] }));
  const r = await runBatch(actions, deps, { limit: 6, failed: new Set(), deadline: Number.MAX_SAFE_INTEGER });
  assert.equal(r.added, 1);
  assert.deepEqual([(ops[0].data as Record<string, unknown>).fileName, (ops[0].data as Record<string, unknown>).fileType], ["Packing tips.pdf", "application/pdf"]);
  assert.deepEqual(r.skipped.map((s) => s.name), ["Scan.pdf", "Gone.pdf"]);
  assert.match(r.skipped[0].reason, /4 MB/);
  assert.deepEqual(r.failed, ["create:BIG", "create:GONE"]);
  assert.equal(r.remaining, 0);
});

test("run: app → Drive upload tags the file with its card and detaches the old one; update falls back if the file is gone", async () => {
  const id = "cccccccc-0000-4000-8000-000000000081";
  const rows = { [id]: row(id, { assigneeIds: [H], filePath: "stored/app-file.pdf", fileName: "eta.pdf", fileType: "application/pdf", fileSize: 2 }) };
  const a = fakeDeps(rows);
  assert.equal(await runAction({ type: "upload", itemId: id, parentId: "FH", name: "eta (from app).pdf", replaces: "OLD" }, a.deps), "uploaded");
  assert.deepEqual(a.uploads[0].meta, { name: "eta (from app).pdf", mimeType: "application/pdf", parentId: "FH", appProperties: { nlTrip: TRIP, nlItem: id } });
  assert.deepEqual(a.log.slice(-1), ["detach OLD"]);
  assert.deepEqual([a.mappings[0].driveFileId, a.mappings[0].itemId, a.mappings[0].origin, a.mappings[0].itemFilePath], ["up1", id, "app", "stored/app-file.pdf"]);

  const b = fakeDeps(rows);
  assert.equal(await runAction({ type: "update", itemId: id, driveFileId: "F9", parentId: "FH", name: "eta.pdf" }, b.deps), "uploaded");
  assert.deepEqual([b.mappings[0].driveFileId, b.mappings[0].driveMd5], ["F9", "updated-md5"]);
  const c = fakeDeps(rows);
  await runAction({ type: "update", itemId: id, driveFileId: "gone-file", parentId: "FH", name: "eta.pdf" }, c.deps);
  assert.deepEqual(c.log, ["drive.upload eta.pdf", "detach gone-file"]);
});

test("run: a batch stops at the file limit and the time budget; failed actions are skipped on the next round", async () => {
  const docs = Array.from({ length: 9 }, (_, i) => `cccccccc-0000-4000-8000-0000000009${String(i).padStart(2, "0")}`);
  const rows = Object.fromEntries(docs.map((id) => [id, row(id, { filePath: "stored/app-file.pdf", fileName: "f.pdf", fileType: "application/pdf", fileSize: 2 })]));
  const actions: Action[] = docs.map((id) => ({ type: "upload", itemId: id, parentId: "EVERY", name: "f.pdf", replaces: null }));
  const one = fakeDeps(rows);
  const r1 = await runBatch(actions, one.deps, { limit: 6, failed: new Set(), deadline: Number.MAX_SAFE_INTEGER });
  assert.deepEqual([r1.uploaded, r1.remaining], [6, 3]);
  const two = fakeDeps(rows);
  const r2 = await runBatch(actions, two.deps, { limit: 6, failed: new Set([`upload:${docs[0]}`]), deadline: 3_500 });
  assert.deepEqual([r2.uploaded, r2.remaining], [2, 6], "two files, then out of time");
  assert.deepEqual(r2.failed, [`upload:${docs[0]}`]);
  const linkOnly = fakeDeps({ [docs[0]]: rows[docs[0]] });
  const r3 = await runBatch([{ type: "link", file: file("x.pdf", everyone), itemId: docs[0] }], linkOnly.deps, { limit: 0, failed: new Set(), deadline: Number.MAX_SAFE_INTEGER });
  assert.equal(r3.remaining, 1, "limit reached before starting");
});
