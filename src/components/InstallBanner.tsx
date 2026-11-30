"use client";
import { useEffect, useState } from "react";
import { X } from "lucide-react";

type BIPEvent = Event & { prompt: () => Promise<void> };

/** Installing matters: on iPhone, only Home Screen apps keep their data long-term. */
export function InstallBanner() {
  const [show, setShow] = useState(false);
  const [ios, setIos] = useState(false);
  const [deferred, setDeferred] = useState<BIPEvent | null>(null);

  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    const dismissed = window.localStorage.getItem("nl-install-dismissed") === "1";
    setIos(/iphone|ipad|ipod/i.test(navigator.userAgent));
    if (!standalone && !dismissed) setShow(true);
    const onPrompt = (e: Event) => { e.preventDefault(); setDeferred(e as BIPEvent); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  if (!show) return null;
  return (
    <div className="mx-4 mb-4 flex items-start gap-3 rounded-2xl border border-line bg-card p-3 text-[14px]">
      <div className="flex-1">
        <p className="font-semibold">Install NomadLedger for offline use</p>
        <p className="text-muted">
          {ios
            ? "Tap the Share button in Safari, then Add to Home Screen. Open it from there so your trips stay on this phone."
            : "Install it so it opens like an app and keeps working with no signal."}
        </p>
        {deferred ? (
          <button className="btn btn-primary mt-2 min-h-[38px] text-[14px]" onClick={() => { void deferred.prompt(); setDeferred(null); }}>Install</button>
        ) : null}
      </div>
      <button aria-label="Dismiss" className="grid size-8 place-items-center rounded-full text-muted" onClick={() => { window.localStorage.setItem("nl-install-dismissed", "1"); setShow(false); }}>
        <X size={16} />
      </button>
    </div>
  );
}
