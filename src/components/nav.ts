"use client";
/** Hash routing keeps every screen on one cached page, so navigation works offline. */
export function navigate(path: string) {
  window.location.hash = path;
}
