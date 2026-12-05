"use client";

/* The OS shell — boot state machine + spatial scene + HUD.
   Boot: integrity -> vault -> engine -> handshake -> ready (Section 2.1).
   Camera consent is gated on the handshake step; camera is never requested at
   boot. All HUD telemetry is local; no analytics beacon exists. */

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useSessionStore } from "@/stores/session";
import { useGestureStore } from "@/stores/gestures";
import { useSettingsStore, hydrateSettings } from "@/stores/settings";
import { useLocationStore } from "@/stores/location";
import { useNotificationStore } from "@/stores/notifications";
import { useWorkspaceStore } from "@/stores/workspace";
import { useVault } from "@/hooks/use-vault";
import { useHandTracking } from "@/hooks/use-hand-tracking";
import { useGestureDispatcher } from "@/hooks/use-gestures";
import { useServiceWorkerRegistration } from "@/hooks/use-pwa";
import { verifyIntegrity, startIntegrityWatch } from "@/core/security/integrity";
import { audit } from "@/core/security/audit-log";
import { audio } from "@/core/audio/synth";
import { startAuthentication } from "@simplewebauthn/browser";
import { detectBrowserCapabilities } from "@/core/platform/capabilities";
import { Hud } from "@/components/hud/hud";
import { Toasts } from "@/components/notifications/toasts";
import { VoiceBar } from "@/components/voice/voice-bar";
import { voiceManager } from "@/core/voice/manager";
import { BootOverlay, VaultModal, ConsentGate } from "@/components/boot/boot";

const SpatialScene = dynamic(
  () => import("@/core/rendering/scene").then((m) => m.SpatialScene),
  { ssr: false }
);
const Overlays = dynamic(
  () => import("@/components/shell/overlays").then((m) => m.Overlays),
  { ssr: false }
);

export default function OsPage() {
  const stage = useSessionStore((s) => s.stage);
  const bootError = useSessionStore((s) => s.bootError);
  const privacyLocked = useSessionStore((s) => s.privacyLocked);
  const setStage = useSessionStore((s) => s.setStage);
  const setBootError = useSessionStore((s) => s.setBootError);
  const setIntegrity = useSessionStore((s) => s.setIntegrity);
  const setAuthenticated = useSessionStore((s) => s.setAuthenticated);
  const setPrivacyLocked = useSessionStore((s) => s.setPrivacyLocked);

  const { initialized, createVault, unlockWithSecret, wipeVault } = useVault();
  const [vaultError, setVaultError] = useState<string | null>(null);
  const [trackingEnabled, setTrackingEnabled] = useState(false);
  const motionSetting = useSettingsStore((s) => s.motionEnabled);
  const sessionMotion = useSessionStore((s) => s.motionEnabled);
  const motionEnabled = motionSetting && sessionMotion;
  const dashboardVideoRef = useRef<HTMLVideoElement>(null);
  const [wallpaperFailed, setWallpaperFailed] = useState(false);
  const [bareDiag, setBareDiag] = useState(false);
  useEffect(() => {
    setBareDiag(new URLSearchParams(window.location.search).has("bare"));
  }, []);
  useEffect(() => {
    const vid = dashboardVideoRef.current;
    if (!vid) return;
    if (!motionEnabled || stage === "vault") {
      vid.pause();
    } else {
      void vid.play().catch(() => undefined);
    }
  }, [motionEnabled, stage]);
  const videoRef = useHandTracking(trackingEnabled && stage === "ready" && !privacyLocked);
  useGestureDispatcher();
  useServiceWorkerRegistration();

  // ---- boot step 1: integrity -------------------------------------------------
  const runIntegrity = useCallback(async () => {
    setStage("integrity");
    setBootError(null);
    const status = await verifyIntegrity();
    setIntegrity(status);
    if (status.state === "failed") {
      setBootError("Integrity verification failed — refusing to boot an unsigned build.");
      setStage("error");
      return;
    }
    startIntegrityWatch(60_000);
    setStage("vault");
  }, [setBootError, setIntegrity, setStage]);

  useEffect(() => {
    runIntegrity();
  }, [runIntegrity]);

  // ---- boot step 2: vault -------------------------------------------------------
  const handleVaultSubmit = useCallback(
    async (secret: string) => {
      audio.unlock();
      const ok = initialized === false ? await createVault(secret) : await unlockWithSecret(secret);
      if (!ok) {
        setVaultError(initialized === false ? "Secret too weak — need 10+ chars with a number or symbol." : "Invalid recovery secret.");
        return;
      }
      setVaultError(null);
      audio.startPad();
      // Vault unlock proves local presence — mint the loopback relay session
      // (ai/voice scopes) so voice + AI panels work without a passkey.
      try {
        const r = await fetch("/api/auth/vault-bootstrap", {
          method: "POST",
          credentials: "same-origin",
        });
        if (r.ok) {
          setAuthenticated(true);
        } else if (r.status === 403) {
          setVaultError("This host enforces passkey sign-in — use CONTINUE WITH PASSKEY above.");
          return;
        }
      } catch {
        /* offline mode still opens local encrypted workspace; network latency chip reports offline */
      }
      setStage("engine");
      setTimeout(() => setStage("handshake"), 2800);
    },
    [createVault, initialized, setAuthenticated, setStage, unlockWithSecret]
  );

  const handlePasskey = useCallback(async () => {
    audio.unlock();
    const caps = detectBrowserCapabilities();
    if (!caps.webAuthn) {
      setVaultError(caps.webAuthnReason ?? "WebAuthn passkeys are not available in this browser.");
      return;
    }
    try {
      const startRes = await fetch("/api/auth/login?step=start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const opts = await startRes.json();
      if (!startRes.ok) {
        setVaultError(
          opts?.error === "no_passkey_registered"
            ? "No passkey enrolled yet — unlock with recovery secret first, then add one in SET."
            : "Passkey sign-in unavailable."
        );
        return;
      }
      const cred = await startAuthentication({ optionsJSON: opts });
      const verifyRes = await fetch("/api/auth/login?step=verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cred),
      });
      const res = await verifyRes.json();
      if (verifyRes.ok && res.verified) {
        setAuthenticated(true);
        setVaultError(null);
        audit("auth", "passkey-session", { ok: true });
        setStage("engine");
        setTimeout(() => setStage("handshake"), 2800);
      } else {
        setVaultError("Passkey verification failed.");
      }
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      setVaultError(
        name === "NotAllowedError"
          ? "Passkey prompt timed out or was cancelled."
          : name === "SecurityError"
            ? "Passkey blocked by browser origin or frame security policy."
            : "Passkey authentication failed or was cancelled."
      );
    }
  }, [setAuthenticated, setStage]);

  // ---- boot step 3: handshake / ready ------------------------------------------
  const handleEnableCamera = useCallback(() => {
    audio.unlock();
    setTrackingEnabled(true);
    useGestureStore.getState().setTracking("requesting");
    audio.readyChime();
    setStage("ready");
    detectGpu();
  }, [setStage]);

  const handleSkipCamera = useCallback(() => {
    audio.unlock();
    useGestureStore.getState().setTracking("fallback");
    audio.readyChime();
    setStage("ready");
    detectGpu();
  }, [setStage]);

  // ---- ready housekeeping --------------------------------------------------------
  useEffect(() => {
    if (stage !== "ready") return;
    audio.startPad();
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((d) => {
        if (d.authenticated) setAuthenticated(true);
      })
      .catch(() => undefined);
  }, [stage, setAuthenticated]);

  // ---- settings hydration + workspace index + GPU probe ------------------------
  useEffect(() => {
    detectGpu();
    void hydrateSettings().then(() => {
      useLocationStore.getState().syncWithSettings(useSettingsStore.getState().geolocationEnabled);
    });
    void useWorkspaceStore.getState().refresh();
  }, []);

  useEffect(() => {
    if (privacyLocked) {
      useLocationStore.getState().clearLocation("privacy-lock");
    }
  }, [privacyLocked]);

  // ---- audit -> spatial notification bridge ---------------------------------------
  useEffect(() => {
    const onAudit = (e: Event) => {
      const entry = (e as CustomEvent).detail as { severity?: string; action?: string };
      if (!entry?.action) return;
      const severity = entry.severity;
      if (severity === "warn" || severity === "critical") {
        const push = useNotificationStore.getState().push;
        const enabled = useSettingsStore.getState().notificationsEnabled;
        if (!enabled) return;
        push(
          severity === "critical" ? "critical" : "warn",
          severity.toUpperCase(),
          entry.action
        );
      }
    };
    window.addEventListener("vyom:audit", onAudit);
    return () => window.removeEventListener("vyom:audit", onAudit);
  }, []);

  // ---- autosave spatial layout -----------------------------------------------------
  useEffect(() => {
    if (stage !== "ready") return;
    const autosave = () => {
      if (!useSettingsStore.getState().autosaveWorkspace) return;
      void useWorkspaceStore.getState().saveCurrent("Autosave");
    };
    const initial = setTimeout(autosave, 5000);
    const id = setInterval(autosave, 30000);
    return () => {
      clearTimeout(initial);
      clearInterval(id);
    };
  }, [stage]);

  // unlock audio on first interaction (autoplay policy)
  useEffect(() => {
    const unlock = () => audio.unlock();
    window.addEventListener("pointerdown", unlock, { once: true });
    return () => window.removeEventListener("pointerdown", unlock);
  }, []);

  // ---- voice OS -------------------------------------------------------------
  useEffect(() => {
    if (stage !== "ready") return;
    voiceManager.init();
    return () => voiceManager.dispose();
  }, [stage]);

  return (
    <main
      aria-label="VYOM Spatial Operating System"
      style={{ position: "relative", height: "100dvh", minHeight: "100%", overflow: "hidden" }}
    >
      <div className="live-wallpaper-layer" aria-hidden="true">
        {!wallpaperFailed && (
          <video
            ref={dashboardVideoRef}
            className="live-wallpaper-video"
            src="/assets/wallpapers/dashboard-live.mp4"
            autoPlay={motionEnabled}
            loop
            muted
            playsInline
            preload="metadata"
            onError={() => setWallpaperFailed(true)}
          />
        )}
        <div className="live-wallpaper-scrim" />
      </div>
      <video ref={videoRef} style={{ display: "none" }} muted playsInline />
      <SpatialScene />
      {bareDiag && (
        <div className="ui-layer" style={{ pointerEvents: "none" }}>
          <div className="bare-diag-tag">BARE DIAG MODE</div>
        </div>
      )}
      {!bareDiag && (
        <div className="ui-layer">
          <Hud />
          <Toasts />
          <VoiceBar />
          <Overlays />
          <BootOverlay stage={stage} bootError={bootError} onRetry={runIntegrity} />
          {stage === "vault" && initialized !== null && (
            <VaultModal
              initialized={initialized}
              error={vaultError}
              onSubmit={handleVaultSubmit}
              onPasskey={handlePasskey}
              onResetVault={async () => {
                await wipeVault();
                setVaultError(null);
              }}
            />
          )}
          {stage === "handshake" && <ConsentGate onEnable={handleEnableCamera} onSkip={handleSkipCamera} />}
          {privacyLocked && stage === "ready" && (
          <div
            className="privacy-overlay"
            onClick={() => {
              setPrivacyLocked(false);
              void import("@/core/security/vault").then(({ vault }) => vault.isInitialized);
            }}
          />
        )}
        </div>
      )}
    </main>
  );
}

let gpuDetected = false;
function detectGpu() {
  if (gpuDetected || typeof window === "undefined") return;
  gpuDetected = true;
  try {
    const caps = detectBrowserCapabilities();
    useSessionStore.getState().setTelemetry({
      gpuName: caps.webgl ? caps.gpuRenderer : "webgl unavailable",
    });
    if (caps.lowEndDevice || !caps.webgl) {
      useSessionStore.getState().setQuality("low");
      useSessionStore.getState().setSoftwareGpu(true);
      document.documentElement.classList.add("vyom-lowfx");
    }
    if (caps.prefersReducedMotion) {
      useSessionStore.getState().setMotionEnabled(false);
    }
  } catch {
    /* non-fatal */
  }
}
