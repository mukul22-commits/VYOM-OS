"use client";

/* Boot sequence UI — Section 2.1. Choreographed stages, spring-based.
   Integrity → vault unlock → engine boot (particle glyph) → camera consent
   gate → ready chime. Pure presentation; the OS page drives the state machine. */

import { useEffect, useRef, useState } from "react";
import type { BootStage } from "@/stores/session";

export function GlyphAssembly() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const W = (canvas.width = 560);
    const H = (canvas.height = 200);

    // rasterize "VYOM" into target points
    const off = document.createElement("canvas");
    off.width = W;
    off.height = H;
    const octx = off.getContext("2d")!;
    octx.font = "900 120px 'Segoe UI', system-ui, sans-serif";
    octx.textAlign = "center";
    octx.textBaseline = "middle";
    octx.fillStyle = "#fff";
    octx.fillText("VYOM", W / 2, H / 2 + 8);

    const data = octx.getImageData(0, 0, W, H).data;
    const targets: { x: number; y: number }[] = [];
    const step = 4;
    for (let y = 0; y < H; y += step) {
      for (let x = 0; x < W; x += step) {
        if (data[(y * W + x) * 4 + 3] > 120) {
          targets.push({ x: x / W, y: y / H });
        }
      }
    }
    // pick ~700 particles
    const chosen: { x: number; y: number }[] = [];
    for (let i = 0; i < Math.min(720, targets.length); i++) {
      chosen.push(targets[Math.floor((i / Math.min(720, targets.length)) * targets.length)]);
    }

    const particles = chosen.map((t) => ({
      tx: t.x,
      ty: t.y,
      x: Math.random(),
      y: Math.random() * 0.4 + 0.3,
      vx: (Math.random() - 0.5) * 0.01,
      vy: (Math.random() - 0.5) * 0.01,
    }));

    const prefersReduced =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (prefersReduced) {
      ctx.clearRect(0, 0, W, H);
      for (const p of particles) {
        ctx.fillStyle = "rgba(180, 205, 255, 0.95)";
        ctx.fillRect(p.tx * W, p.ty * H, 2.2, 2.2);
      }
      return;
    }

    let raf = 0;
    const start = performance.now();
    const DURATION = 2600;

    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / DURATION);
      const e = 1 - Math.pow(1 - t, 3); // cubic ease-out (assembly, not state easing)
      ctx.clearRect(0, 0, W, H);
      for (const p of particles) {
        p.x += (p.tx - p.x) * 0.08 + p.vx;
        p.y += (p.ty - p.y) * 0.08 + p.vy;
        const a = 0.25 + e * 0.75;
        const cx = p.x * W;
        const cy = p.y * H;
        const col = `rgba(${170 + Math.sin(now * 0.002 + p.x * 20) * 40}, ${200}, 255, ${a})`;
        ctx.fillStyle = col;
        ctx.fillRect(cx, cy, 2.2, 2.2);
      }
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-label="VYOM spatial glyph assembly"
      style={{ width: "min(60vw, 560px)", height: "auto", opacity: 0.95 }}
    />
  );
}

export function BootOverlay({
  stage,
  bootError,
  onRetry,
}: {
  stage: BootStage;
  bootError: string | null;
  onRetry: () => void;
}) {
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    if (stage === "ready") {
      const t = setTimeout(() => setVisible(false), 700);
      return () => clearTimeout(t);
    }
  }, [stage]);

  if (!visible) return null;

  const labels: Record<BootStage, string> = {
    idle: "VYOM",
    integrity: "VERIFYING INTEGRITY",
    vault: "VAULT",
    engine: "ASSEMBLING WORLD",
    handshake: "SENSORS",
    ready: "",
    error: "BOOT FAILED",
  };

  return (
    <div className="boot-overlay">
      <div className="boot-inner">
        {stage === "engine" ? (
          <GlyphAssembly />
        ) : (
          <div className="boot-glyph">
            <span className="boot-logo">V</span>
            <span className="boot-word">VYOM</span>
          </div>
        )}
        <div className="boot-stage">{labels[stage]}</div>
        {bootError && (
          <div className="boot-error">
            <div>{bootError}</div>
            <button type="button" className="glass-btn" onClick={onRetry}>
              RETRY
            </button>
          </div>
        )}
        {stage !== "ready" && stage !== "error" && (
          <div className="boot-progress">
            <span className="boot-dot" />
            <span className="boot-dot" />
            <span className="boot-dot" />
          </div>
        )}
      </div>
    </div>
  );
}

export function VaultModal({
  initialized,
  error,
  onSubmit,
  onPasskey,
  onResetVault,
}: {
  initialized: boolean | null;
  error: string | null;
  onSubmit: (secret: string) => void;
  onPasskey?: () => void;
  onResetVault?: () => Promise<void> | void;
}) {
  const [secret, setSecret] = useState("");
  const [confirm, setConfirm] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [videoFailed, setVideoFailed] = useState(false);
  const creating = initialized === false;
  const shownError = localError ?? error;

  const submit = () => {
    if (creating && secret !== confirm) {
      setLocalError("Recovery secrets do not match.");
      return;
    }
    setLocalError(null);
    onSubmit(secret);
  };

  return (
    <div className="modal-overlay passkey-lock-overlay">
      <div className="live-wallpaper-layer passkey-wallpaper" aria-hidden="true">
        {!videoFailed && (
          <video
            className="live-wallpaper-video"
            src="/assets/wallpapers/passkey-live.mp4"
            autoPlay
            loop
            muted
            playsInline
            preload="metadata"
            onError={() => setVideoFailed(true)}
          />
        )}
        <div className="live-wallpaper-scrim passkey-scrim" />
      </div>
      <div
        className="modal passkey-modal-card"
        role="dialog"
        aria-modal="true"
        aria-label={creating ? "Create Local Vault" : "Unlock Local Vault"}
      >
        <div className="modal-title">{creating ? "CREATE VAULT" : "UNLOCK VAULT"}</div>
        <div className="modal-sub">
          {creating
            ? "Set a recovery secret (min 10 chars, include a number or symbol). Your data is encrypted with AES-256-GCM; the plaintext key never leaves this device."
            : "Sign in with your passkey, or enter your recovery secret to unlock local data."}
        </div>
        {!creating && onPasskey && (
          <button type="button" className="glass-btn primary" onClick={onPasskey}>
            CONTINUE WITH PASSKEY
          </button>
        )}
        {!creating && <div className="modal-sub divider">— or recovery secret —</div>}
        <input
          className="vault-input"
          type="password"
          aria-label="Recovery secret"
          autoComplete={creating ? "new-password" : "current-password"}
          placeholder="Recovery secret"
          value={secret}
          onChange={(e) => {
            setSecret(e.target.value);
            if (localError) setLocalError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !creating) submit();
          }}
        />
        {creating && (
          <input
            className="vault-input"
            type="password"
            aria-label="Confirm recovery secret"
            autoComplete="new-password"
            placeholder="Confirm secret"
            value={confirm}
            onChange={(e) => {
              setConfirm(e.target.value);
              if (localError) setLocalError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") submit();
            }}
          />
        )}
        {shownError && <div className="vault-error" role="alert">{shownError}</div>}
        <button className="glass-btn primary" onClick={submit}>
          {creating ? "CREATE & UNLOCK" : "UNLOCK"}
        </button>

        {!creating && onResetVault && !confirmingReset && (
          <button
            type="button"
            className="glass-btn"
            style={{ marginTop: "8px", opacity: 0.8, fontSize: "11px" }}
            onClick={() => setConfirmingReset(true)}
          >
            FORGOT SECRET? RESET LOCAL VAULT
          </button>
        )}

        {!creating && onResetVault && confirmingReset && (
          <div
            style={{
              marginTop: "10px",
              padding: "10px",
              borderRadius: "10px",
              border: "1px solid rgba(255, 130, 130, 0.35)",
              background: "rgba(90, 20, 28, 0.35)",
            }}
          >
            <div className="modal-sub" style={{ marginBottom: "8px", fontSize: "11px" }}>
              Zero-knowledge vault keys cannot be recovered if forgotten. Resetting erases encrypted
              local vault data on this browser so you can create a new recovery secret.
            </div>
            <div style={{ display: "flex", gap: "8px", justifyContent: "flex-end" }}>
              <button
                type="button"
                className="glass-btn"
                disabled={resetting}
                onClick={() => setConfirmingReset(false)}
              >
                CANCEL
              </button>
              <button
                type="button"
                className="glass-btn primary"
                disabled={resetting}
                onClick={async () => {
                  setResetting(true);
                  try {
                    await onResetVault();
                    setSecret("");
                    setConfirm("");
                    setLocalError(null);
                    setConfirmingReset(false);
                  } finally {
                    setResetting(false);
                  }
                }}
              >
                {resetting ? "RESETTING..." : "CONFIRM RESET"}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function ConsentGate({
  onEnable,
  onSkip,
}: {
  onEnable: () => void;
  onSkip: () => void;
}) {
  return (
    <div className="modal-overlay">
      <div className="modal" role="dialog" aria-modal="true" aria-label="Hand Tracking Consent">
        <div className="modal-title">HAND TRACKING</div>
        <div className="modal-sub">
          Enable the camera to track your hands? Frames are processed on-device
          and never leave this browser. You can revoke this any time from the
          security chip.
        </div>
        <div className="modal-actions">
          <button type="button" className="glass-btn primary" onClick={onEnable}>
            ENABLE
          </button>
          <button type="button" className="glass-btn" onClick={onSkip}>
            SKIP — USE MOUSE
          </button>
        </div>
      </div>
    </div>
  );
}
