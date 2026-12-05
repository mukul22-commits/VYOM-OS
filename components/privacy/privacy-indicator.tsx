"use client";

/* Privacy indicators — CAM / MIC / SCREEN badges driven by the active-capture
   registry. Nothing here can display an indicator that was not registered by
   an actual capture session (camera.ts / screen.ts / gesture bus / voice). */

import { useEffect } from "react";
import { usePrivacyStore } from "@/stores/privacy";

export function PrivacyIndicator() {
  const captures = usePrivacyStore((s) => s.captures);
  const refresh = usePrivacyStore((s) => s.refresh);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, 1500);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const cam = captures.some((c) => c.kind === "camera");
  const mic = captures.some((c) => c.kind === "microphone");
  const screen = captures.some((c) => c.kind === "screen");

  return (
    <span className="privacy-strip">
      {cam && <span className="privacy-indicator cam">● CAM</span>}
      {mic && <span className="privacy-indicator mic">● MIC</span>}
      {screen && <span className="privacy-indicator screen">● SCREEN</span>}
      {!cam && !mic && !screen && <span className="privacy-indicator none">NO CAPTURE</span>}
    </span>
  );
}