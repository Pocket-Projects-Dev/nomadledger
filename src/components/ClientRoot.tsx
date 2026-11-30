"use client";
import dynamic from "next/dynamic";

// The app runs entirely on the device (IndexedDB), so it is never rendered on the server.
const App = dynamic(() => import("./App"), {
  ssr: false,
  loading: () => <div className="grid min-h-dvh place-items-center text-muted">Opening your trips…</div>,
});

export default function ClientRoot() {
  return <App />;
}
