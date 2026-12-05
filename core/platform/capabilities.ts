/* Centralized browser & device capability detection.
   Never assumes browser APIs exist; safely returns explicit capability flags
   and actionable human-readable reasons for unsupported or insecure contexts. */

export interface BrowserCapabilities {
  browser: boolean;
  isSecureContext: boolean;
  webgl: boolean;
  webgl2: boolean;
  gpuRenderer: string;
  softwareGpu: boolean;
  webAudio: boolean;
  mediaDevices: boolean;
  mediaRecorder: boolean;
  preferredAudioMime: string | null;
  speechRecognition: boolean;
  speechSynthesis: boolean;
  webAuthn: boolean;
  webAuthnReason: string | null;
  indexedDB: boolean;
  localStorage: boolean;
  resizeObserver: boolean;
  intersectionObserver: boolean;
  fullscreen: boolean;
  coarsePointer: boolean;
  prefersReducedMotion: boolean;
  deviceMemoryGb: number | null;
  cpuCores: number | null;
  lowEndDevice: boolean;
}

const AUDIO_MIME_CANDIDATES = [
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/mp4;codecs=mp4a.40.2",
  "audio/mp4",
  "audio/ogg;codecs=opus",
  "audio/aac",
];

export function pickSupportedAudioMime(): string | null {
  if (typeof MediaRecorder === "undefined" || typeof MediaRecorder.isTypeSupported !== "function") {
    return null;
  }
  for (const mime of AUDIO_MIME_CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      /* ignore invalid mime probes */
    }
  }
  return null;
}

export function probeWebGL(): { webgl: boolean; webgl2: boolean; renderer: string; softwareGpu: boolean } {
  if (typeof document === "undefined") {
    return { webgl: false, webgl2: false, renderer: "ssr", softwareGpu: false };
  }
  try {
    const forceFallback =
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("fallback2d") === "1";
    if (forceFallback) {
      return { webgl: false, webgl2: false, renderer: "fallback2d-forced", softwareGpu: true };
    }
    const canvas = document.createElement("canvas");
    const gl2 = canvas.getContext("webgl2");
    const gl1 = gl2 ?? canvas.getContext("webgl") ?? canvas.getContext("experimental-webgl");
    if (!gl1) {
      return { webgl: false, webgl2: false, renderer: "unavailable", softwareGpu: true };
    }
    const glCtx = gl1 as WebGLRenderingContext;
    const ext = glCtx.getExtension("WEBGL_debug_renderer_info");
    const renderer = ext
      ? String(glCtx.getParameter(ext.UNMASKED_RENDERER_WEBGL))
      : String(glCtx.getParameter(glCtx.RENDERER) ?? "unknown");
    const softwareGpu = /basic render|swiftshader|llvmpipe|software|warp|mesa offscreen/i.test(renderer);
    return {
      webgl: true,
      webgl2: Boolean(gl2),
      renderer: renderer || "unknown",
      softwareGpu,
    };
  } catch {
    return { webgl: false, webgl2: false, renderer: "probe-error", softwareGpu: true };
  }
}

export function detectBrowserCapabilities(): BrowserCapabilities {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return {
      browser: false,
      isSecureContext: false,
      webgl: false,
      webgl2: false,
      gpuRenderer: "ssr",
      softwareGpu: false,
      webAudio: false,
      mediaDevices: false,
      mediaRecorder: false,
      preferredAudioMime: null,
      speechRecognition: false,
      speechSynthesis: false,
      webAuthn: false,
      webAuthnReason: "Not running in a browser context.",
      indexedDB: false,
      localStorage: false,
      resizeObserver: false,
      intersectionObserver: false,
      fullscreen: false,
      coarsePointer: false,
      prefersReducedMotion: false,
      deviceMemoryGb: null,
      cpuCores: null,
      lowEndDevice: false,
    };
  }

  const nav = navigator as Navigator & { deviceMemory?: number };
  const win = window as Window & {
    webkitAudioContext?: typeof AudioContext;
    SpeechRecognition?: unknown;
    webkitSpeechRecognition?: unknown;
    PublicKeyCredential?: unknown;
  };

  const isSecureContext = Boolean(window.isSecureContext);
  const gl = probeWebGL();
  const webAudio = Boolean(window.AudioContext || win.webkitAudioContext);
  const mediaDevices = Boolean(navigator.mediaDevices?.getUserMedia);
  const mediaRecorder = typeof MediaRecorder !== "undefined";
  const preferredAudioMime = pickSupportedAudioMime();
  const speechRecognition = Boolean(win.SpeechRecognition || win.webkitSpeechRecognition);
  const speechSynthesis = "speechSynthesis" in window;

  const hasPublicKeyCredential = typeof win.PublicKeyCredential !== "undefined";
  const webAuthn = isSecureContext && hasPublicKeyCredential;
  const webAuthnReason = !isSecureContext
    ? "Passkeys require HTTPS or localhost (current origin is not a secure context)."
    : !hasPublicKeyCredential
      ? "WebAuthn passkeys are not supported in this browser; unlock using your recovery secret."
      : null;

  let hasIndexedDb = false;
  try {
    hasIndexedDb = typeof indexedDB !== "undefined";
  } catch {
    hasIndexedDb = false;
  }

  let hasLocalStorage = false;
  try {
    hasLocalStorage = typeof window.localStorage !== "undefined";
  } catch {
    hasLocalStorage = false;
  }

  const mm = typeof window.matchMedia === "function" ? window.matchMedia.bind(window) : null;
  const coarsePointer = Boolean(mm?.("(pointer: coarse)").matches);
  const prefersReducedMotion = Boolean(mm?.("(prefers-reduced-motion: reduce)").matches);
  const deviceMemoryGb = typeof nav.deviceMemory === "number" ? nav.deviceMemory : null;
  const cpuCores = typeof nav.hardwareConcurrency === "number" ? nav.hardwareConcurrency : null;
  const lowEndDevice =
    gl.softwareGpu ||
    (deviceMemoryGb !== null && deviceMemoryGb <= 2) ||
    (cpuCores !== null && cpuCores <= 2);

  return {
    browser: true,
    isSecureContext,
    webgl: gl.webgl,
    webgl2: gl.webgl2,
    gpuRenderer: gl.renderer,
    softwareGpu: gl.softwareGpu,
    webAudio,
    mediaDevices,
    mediaRecorder,
    preferredAudioMime,
    speechRecognition,
    speechSynthesis,
    webAuthn,
    webAuthnReason,
    indexedDB: hasIndexedDb,
    localStorage: hasLocalStorage,
    resizeObserver: typeof ResizeObserver !== "undefined",
    intersectionObserver: typeof IntersectionObserver !== "undefined",
    fullscreen: Boolean(document.documentElement?.requestFullscreen),
    coarsePointer,
    prefersReducedMotion,
    deviceMemoryGb,
    cpuCores,
    lowEndDevice,
  };
}
