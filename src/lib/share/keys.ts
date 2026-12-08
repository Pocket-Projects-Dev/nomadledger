import "server-only";
// The key logic lives in keylogic.ts so it can be unit-tested; this file keeps it off the client.
export { personalKey, keyMatches, resolveViewer, canSee, type Viewer } from "./keylogic";
