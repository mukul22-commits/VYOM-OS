"use client";

/* Vision & Multimodal panel — camera/screen sessions (consent-gated, never
   continuous by default), Gemini Multimodal Vision analysis via authenticated
   POST /api/vision/analyze, file upload / single-frame capture, local browser
   heuristic provider, gesture status, multimodal context, and intent resolver. */

import { useEffect, useRef, useState } from "react";
import { useShellStore } from "@/stores/shell";
import { usePrivacyStore } from "@/stores/privacy";
import { useAiStore } from "@/stores/ai";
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

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
const ALLOWED_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);

type GeminiVisionMode = "screen" | "ocr" | "error" | "document" | "qa";

export function VisionPanel() {
  const closePanel = useShellStore((s) => s.closePanel);
  const openPanel = useShellStore((s) => s.openPanel);
  const setScreenContext = useAiStore((s) => s.setScreenContext);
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

  const [uploadedImage, setUploadedImage] = useState<{ dataUrl: string; name: string; bytes: number } | null>(null);
  const [visionMode, setVisionMode] = useState<GeminiVisionMode>("screen");
  const [visionQuestion, setVisionQuestion] = useState("");
  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [visionError, setVisionError] = useState<string | null>(null);
  const [visionResult, setVisionResult] = useState<{
    mode: string;
    model: string;
    analysis: string;
    durationMs: number;
    redactions: number;
  } | null>(null);

  const lastCameraPixels = useRef<Uint8ClampedArray | undefined>(undefined);
  const lastScreenPixels = useRef<Uint8ClampedArray | undefined>(undefined);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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

  const captureSingleFrame = async (source: "camera" | "screen") => {
    const stream = source === "camera" ? camSession.getStream() : screenSession.getStream();
    if (!stream) {
      flash(`start a ${source} session first to grab a snapshot`);
      return;
    }
    try {
      const video = document.createElement("video");
      video.muted = true;
      video.srcObject = stream;
      await video.play().catch(() => undefined);
      await new Promise((r) => window.setTimeout(r, 120));
      const width = video.videoWidth || 640;
      const height = video.videoHeight || 360;
      const scale = Math.min(1, 1280 / width);
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("canvas 2d context unavailable");
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
      const approxBytes = Math.round((dataUrl.length * 3) / 4);
      setUploadedImage({
        dataUrl,
        name: `${source}-snapshot-${new Date().toISOString().slice(11, 19).replace(/:/g, "")}.jpg`,
        bytes: approxBytes,
      });
      setVisionError(null);
      flash(`captured single ${source} frame (${Math.round(approxBytes / 1024)} KB)`);
    } catch (err) {
      setVisionError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleFileChange = (file: File | undefined) => {
    if (!file) return;
    if (!ALLOWED_MIME.has(file.type)) {
      setVisionError("Only PNG, JPEG, and WebP images are supported.");
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setVisionError("Image exceeds the 4 MB upload limit.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setUploadedImage({ dataUrl: reader.result, name: file.name, bytes: file.size });
        setVisionError(null);
      }
    };
    reader.onerror = () => setVisionError("Could not read image file.");
    reader.readAsDataURL(file);
  };

  const runGeminiVision = async () => {
    if (!consentConfirmed) {
      setVisionError("Confirm consent before sending image/screen context to the server AI gateway.");
      return;
    }
    if (!uploadedImage && !frameText.trim() && !visionQuestion.trim()) {
      setVisionError("Attach an image, capture a frame, or enter text/question to analyze.");
      return;
    }
    setAnalyzing(true);
    setVisionError(null);
    try {
      const res = await fetch("/api/vision/analyze", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: visionMode,
          imageDataUrl: uploadedImage?.dataUrl,
          textContext: frameText.trim() || undefined,
          question: visionQuestion.trim() || undefined,
          consentConfirmed: true,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        detail?: string;
        mode?: string;
        model?: string;
        analysis?: string;
        durationMs?: number;
        redactions?: number;
      };
      if (!res.ok) {
        setVisionError(
          res.status === 401
            ? "Sign in with your passkey or local session to run Gemini Vision analysis."
            : res.status === 503
              ? "Server Gemini provider is not configured (GEMINI_API_KEY missing)."
              : data.detail || data.error || `Vision request failed (HTTP ${res.status})`
        );
        return;
      }
      const result = {
        mode: data.mode ?? visionMode,
        model: data.model ?? "gemini",
        analysis: data.analysis ?? "",
        durationMs: data.durationMs ?? 0,
        redactions: data.redactions ?? 0,
      };
      setVisionResult(result);
      setLastOutput({ op: result.mode, text: result.analysis, provenance: "live" });
    } catch (err) {
      setVisionError(err instanceof Error ? err.message : String(err));
    } finally {
      setAnalyzing(false);
    }
  };

  const sendResultToAssistant = () => {
    const text = visionResult?.analysis || lastOutput?.text || frameText.trim();
    if (!text) return;
    setScreenContext({
      source: visionResult ? `vision:${visionResult.mode}` : "vision-panel",
      text,
    });
    openPanel("assistant");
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
        <div className="personal-card-title">Gemini Multimodal Vision (Server Gateway)</div>
        <div className="personal-line dim">
          Upload a screenshot/document (PNG, JPEG, or WebP, max 4 MB) or grab a single frame from an active capture
          session. Nothing is sent without explicit consent.
        </div>
        <div className="personal-input-row">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="personal-input"
            aria-label="Upload image for vision analysis"
            onChange={(e) => handleFileChange(e.target.files?.[0])}
          />
          <button
            type="button"
            className="action-btn tiny"
            disabled={!screenActive}
            onClick={() => void captureSingleFrame("screen")}
          >
            GRAB SCREEN
          </button>
          <button
            type="button"
            className="action-btn tiny"
            disabled={!camActive}
            onClick={() => void captureSingleFrame("camera")}
          >
            GRAB CAMERA
          </button>
          {uploadedImage && (
            <button
              type="button"
              className="action-btn tiny"
              onClick={() => {
                setUploadedImage(null);
                if (fileInputRef.current) fileInputRef.current.value = "";
              }}
            >
              REMOVE
            </button>
          )}
        </div>

        {uploadedImage && (
          <div className="personal-line dim tabular-nums">
            Attached: <b>{uploadedImage.name}</b> ({Math.round(uploadedImage.bytes / 1024)} KB)
          </div>
        )}

        <div className="personal-input-row">
          <select
            className="personal-input"
            aria-label="Vision analysis mode"
            value={visionMode}
            onChange={(e) => setVisionMode(e.target.value as GeminiVisionMode)}
          >
            <option value="screen">Screen Analysis</option>
            <option value="ocr">OCR Text Extraction</option>
            <option value="error">Error Diagnosis</option>
            <option value="document">Document Summary</option>
            <option value="qa">Visual Q&A</option>
          </select>
          <input
            className="personal-input"
            placeholder="Optional question about this image or screen…"
            value={visionQuestion}
            onChange={(e) => setVisionQuestion(e.target.value)}
          />
        </div>

        <label className="vyom-check-label" style={{ marginTop: 4 }}>
          <input
            type="checkbox"
            checked={consentConfirmed}
            onChange={(e) => setConsentConfirmed(e.target.checked)}
          />
          <span>I consent to sending this snapshot/text to the server AI gateway for one-time analysis.</span>
        </label>

        <div className="personal-input-row">
          <button
            type="button"
            className="action-btn tiny"
            disabled={analyzing || !consentConfirmed}
            onClick={() => void runGeminiVision()}
          >
            {analyzing ? "ANALYZING…" : "ANALYZE WITH GEMINI"}
          </button>
          {(visionResult || lastOutput || frameText.trim()) && (
            <button type="button" className="action-btn tiny" onClick={sendResultToAssistant}>
              SEND TO AI ASSISTANT
            </button>
          )}
        </div>

        {visionError && <div className="vault-error" role="alert">{visionError}</div>}

        {visionResult && (
          <div className="personal-line cyber-msg" style={{ whiteSpace: "pre-wrap" }}>
            <b>{visionResult.mode.toUpperCase()}</b> · {visionResult.model} · {visionResult.durationMs}ms
            {visionResult.redactions > 0 ? ` · ${visionResult.redactions} redaction(s)` : ""}
            <br />
            {visionResult.analysis}
          </div>
        )}
      </div>

      <div className="personal-card">
        <div className="personal-card-title">
          Local Provider: {providerInfo.status.toUpperCase()} {providerInfo.provider && <span className="personal-row-meta dim">({providerInfo.provider})</span>}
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