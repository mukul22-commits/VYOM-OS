"use client";

/* Vision & Multimodal panel — camera/screen sessions (consent-gated, never
   continuous by default), vision provider status, OCR/document/objects/screen
   analysis, gesture status, multimodal context with redaction, and the intent
   resolver for the example utterances. The production default is "no provider"
   — analysis stays honestly unavailable until a provider is attached. */

import { useEffect, useRef, useState } from "react";
import { useShellStore } from "@/stores/shell";
import { usePrivacyStore } from "@/stores/privacy";
import { CameraSession } from "@/core/vision/camera";
import { ScreenCaptureSession } from "@/core/vision/screen";
import {
  visionProviderStatus,
  attachVisionProvider,
  fixtureVisionProvider,
  runVisionAnalysis,
} from "@/core/vision/providers";
import { browserVisionProvider, grabFrame } from "@/core/vision/browser-provider";
import { getContinuousCapturePolicy, setContinuousCapturePolicy } from "@/core/vision/privacy";
import { gestureStatus, describeGesture } from "@/core/vision/gestures";
import { buildContext, contextSummary } from "@/core/multimodal/context-engine";
import { resolveIntent, type IntentAction } from "@/core/multimodal/intent";
import { ProvenanceBadge } from "@/modules/visualization/graphs";

export function VisionPanel() {
  const closePanel = useShellStore((s) => s.closePanel);
  const privacyRefresh = usePrivacyStore((s) => s.refresh);
  const captures = usePrivacyStore((s) => s.captures);
  const [providerInfo, setProviderInfo] = useState(visionProviderStatus());
  const [camSession] = useState(() => new CameraSession("vision"));
  const [screenSession] = useState(() => new ScreenCaptureSession("vision-screen"));
  const [camActive, setCamActive] = useState(false);
  const [screenActive, setScreenActive] = useState(false);
  const [frameText, setFrameText] = useState("");
  const [utterance, setUtterance] = useState("");
  const [transcript, setTranscript] = useState("");
  const [msg, setMsg] = useState("");
  const [lastOutput, setLastOutput] = useState<{ op: string; text: string; provenance: string } | null>(null);
  const lastCameraPixels = useRef<Uint8ClampedArray | undefined>(undefined);
  const lastScreenPixels = useRef<Uint8ClampedArray | undefined>(undefined);

  useEffect(() => {
    privacyRefresh();
  }, [privacyRefresh, camActive, screenActive]);

  useEffect(() => {
    return () => {
      void camSession.stop();
      void screenSession.stop();
    };
  }, [camSession, screenSession]);

  const flash = (m: string) => {
    setMsg(m);
    window.setTimeout(() => setMsg(""), 6000);
  };

  const startCam = async () => {
    try {
      await camSession.start();
      setCamActive(true);
      privacyRefresh();
      flash("camera session started (consent granted)");
    } catch (err) {
      flash(`camera: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const stopCam = async () => {
    await camSession.stop();
    setCamActive(false);
    privacyRefresh();
    flash("camera session stopped");
  };

  const startScreen = async () => {
    try {
      await screenSession.start();
      setScreenActive(true);
      privacyRefresh();
      flash("screen capture started (explicit consent)");
    } catch (err) {
      flash(`screen: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const stopScreen = async () => {
    await screenSession.stop();
    setScreenActive(false);
    privacyRefresh();
    flash("screen capture stopped");
  };

  const runOp = async (op: "ocr" | "document" | "objects" | "screen") => {
    try {
      let data: unknown = frameText;
      const liveCapable = providerInfo.provider === browserVisionProvider.name && (op === "objects" || op === "screen");
      if (liveCapable) {
        const source: "camera" | "screen" = op === "screen" && screenActive ? "screen" : "camera";
        const stream = source === "camera" ? camSession.getStream() : screenSession.getStream();
        if (!stream) throw new Error(`start a ${source} session first — the live provider analyzes real frames`);
        const video = document.createElement("video");
        video.muted = true;
        video.srcObject = stream;
        await video.play().catch(() => undefined);
        await new Promise((r) => window.setTimeout(r, 120));
        const store = source === "camera" ? lastCameraPixels : lastScreenPixels;
        const grabbed = grabFrame(video, source, store.current);
        store.current = grabbed.pixels;
        data = grabbed.snapshot;
      }
      const output = await runVisionAnalysis(op, data, "operator");
      setLastOutput({ op, text: output.text, provenance: output.provenance });
    } catch (err) {
      setLastOutput({ op, text: err instanceof Error ? err.message : String(err), provenance: "unknown" });
    }
  };

  const attachFixture = () => {
    attachVisionProvider(fixtureVisionProvider, "operator");
    setProviderInfo(visionProviderStatus());
    flash("LAB fixture provider attached — outputs are labeled LAB, never live vision");
  };

  const attachBrowser = () => {
    attachVisionProvider(browserVisionProvider, "operator");
    setProviderInfo(visionProviderStatus());
    flash("browser LIVE provider attached — real frame analysis; start camera/screen then run OBJECTS or SCREEN");
  };

  const detachProvider = () => {
    attachVisionProvider(null, "operator");
    setProviderInfo(visionProviderStatus());
    flash("vision provider detached — analysis unavailable");
  };

  const gesture = gestureStatus();
  const context = buildContext({
    transcript: transcript || undefined,
    text: frameText || undefined,
    screenText: screenActive ? frameText || undefined : undefined,
    documentText: lastOutput?.op === "document" ? lastOutput.text : undefined,
    gesture: describeGesture(gesture),
  });
  const resolved = utterance.trim() ? resolveIntent(utterance, context) : null;

  return (
    <div className="agents-section personal-panel">
      <div className="settings-group-label">Vision & Multimodal</div>
      {msg && <div className="personal-line cyber-msg">{msg}</div>}

      <div className="personal-card">
        <div className="personal-card-title">
          Provider: {providerInfo.status.toUpperCase()} {providerInfo.provider && <span className="personal-row-meta dim">({providerInfo.provider})</span>}
        </div>
        <div className="personal-line dim">
          Production default has no provider — analysis is unavailable until one is attached. BROWSER (LIVE) analyzes real
          camera/screen frames heuristically; the fixture is LAB-only.
        </div>
        <div className="personal-input-row">
          <button className="action-btn tiny" onClick={attachBrowser}>
            ATTACH BROWSER (LIVE)
          </button>
          <button className="action-btn tiny" onClick={attachFixture}>
            ATTACH LAB FIXTURE
          </button>
          <button className="action-btn tiny" onClick={detachProvider}>
            DETACH
          </button>
          <button className="action-btn tiny" onClick={closePanel}>
            CLOSE
          </button>
        </div>
      </div>

      <div className="personal-card">
        <div className="personal-card-title">Capture sessions</div>
        <div className="personal-line dim">
          Continuous capture policy: <b>{getContinuousCapturePolicy().toUpperCase()}</b> — change requires explicit operator action.
        </div>
        <div className="personal-input-row">
          <select
            className="personal-input"
            value={getContinuousCapturePolicy()}
            onChange={(e) => {
              setContinuousCapturePolicy(e.target.value as "never" | "session-only" | "always", "operator");
              flash(`continuous capture policy → ${e.target.value}`);
            }}
          >
            <option value="never">never</option>
            <option value="session-only">session-only</option>
            <option value="always">always (explicit)</option>
          </select>
          <button className={`action-btn tiny ${camActive ? "live" : ""}`} onClick={() => void (camActive ? stopCam() : startCam())}>
            {camActive ? "STOP CAMERA" : "START CAMERA"}
          </button>
          <button className={`action-btn tiny ${screenActive ? "live" : ""}`} onClick={() => void (screenActive ? stopScreen() : startScreen())}>
            {screenActive ? "STOP SCREEN" : "START SCREEN"}
          </button>
        </div>
        <div className="personal-line dim">
          Active captures:{" "}
          {captures.length === 0 ? "none" : captures.map((c) => `${c.kind.toUpperCase()} (${c.purpose})`).join(", ")}
        </div>
      </div>

      <div className="personal-card">
        <div className="personal-card-title">Analysis (sample text as captured frame)</div>
        <textarea
          className="personal-input soc-log-input"
          placeholder="frame text / document content / error text…"
          value={frameText}
          onChange={(e) => setFrameText(e.target.value)}
        />
        <div className="personal-input-row">
          {(["ocr", "document", "objects", "screen"] as const).map((op) => (
            <button key={op} className="action-btn tiny" onClick={() => void runOp(op)}>
              {op.toUpperCase()}
            </button>
          ))}
        </div>
        {lastOutput && (
          <div className="personal-line cyber-msg">
            <b>{lastOutput.op}</b> <ProvenanceBadge p={lastOutput.provenance} />
            <br />
            {lastOutput.text}
          </div>
        )}
      </div>

      <div className="personal-card">
        <div className="personal-card-title">Gesture status</div>
        <div className="personal-line dim">{describeGesture(gesture)}</div>
      </div>

      <div className="personal-card">
        <div className="personal-card-title">Multimodal context (redacted)</div>
        <div className="personal-line dim">{contextSummary(context)}</div>
        <div className="personal-line dim">modalities: {context.modalities.join(", ") || "none"} · redaction: ON</div>
      </div>

      <div className="personal-card">
        <div className="personal-card-title">Intent resolver</div>
        <div className="personal-input-row">
          <input
            className="personal-input"
            placeholder='e.g. "read this document", "explain this error on screen"…'
            value={utterance}
            onChange={(e) => setUtterance(e.target.value)}
          />
          <input
            className="personal-input"
            placeholder="voice transcript (optional)"
            value={transcript}
            onChange={(e) => setTranscript(e.target.value)}
          />
        </div>
        {resolved && (
          <div className="personal-line cyber-msg">
            <b>{resolved.intent.label}</b> · {resolved.satisfied ? "EXECUTABLE" : "BLOCKED"} · {resolved.plan}
          </div>
        )}
      </div>

      <button className="action-btn tiny" onClick={closePanel}>
        CLOSE
      </button>
    </div>
  );
}

export type { IntentAction };