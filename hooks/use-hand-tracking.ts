"use client";

/* useHandTracking — owns the camera consent gate and the MediaPipe session.
   Camera is never requested at boot; only when the user opts into hand
   tracking (Section 1.5). Degrades gracefully to fallback mode. */

import { useEffect, useRef } from "react";
import { HandTrackingSession } from "@/core/gesture-engine/bus";
import { useGestureStore } from "@/stores/gestures";
import { useSessionStore } from "@/stores/session";

export function useHandTracking(enabled: boolean) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const sessionRef = useRef<HandTrackingSession | null>(null);

  useEffect(() => {
    if (!enabled) {
      sessionRef.current?.stop();
      sessionRef.current = null;
      return;
    }
    const video = videoRef.current;
    if (!video) return;

    let cancelled = false;
    (async () => {
      const session = new HandTrackingSession(video);
      sessionRef.current = session;
      useGestureStore.getState().setTracking("requesting");
      try {
        await session.start();
      } catch {
        if (!cancelled) {
          useGestureStore.getState().setTracking("fallback");
        }
      }
    })();

    return () => {
      cancelled = true;
      sessionRef.current?.stop();
      sessionRef.current = null;
    };
  }, [enabled]);

  useEffect(() => {
    // track privacy lock: blank the camera feed
    const unsub = useSessionStore.subscribe((s, prev) => {
      if (s.privacyLocked && !prev.privacyLocked) {
        sessionRef.current?.stop();
      }
    });
    return unsub;
  }, []);

  return videoRef;
}
