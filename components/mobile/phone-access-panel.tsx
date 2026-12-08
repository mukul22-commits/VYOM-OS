"use client";

/* Phone Access & Remote Mobility Panel — resolves the phone-reachable URL
   (automatically switching from private ais-dev sandboxes or localhost to the
   Shared App URL or LAN IP so scanning/pasting never hits a 404 Not Found),
   renders a standards-compliant SVG QR code, and supports Copy/Share/PWA install. */

import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Check,
  Copy,
  Globe,
  Network,
  Share2,
  Smartphone,
  X,
} from "lucide-react";
import { useShellStore } from "@/stores/shell";
import { useNetworkStore } from "@/stores/network";
import { generateQrMatrix } from "@/core/network/qr";
import { resolvePhoneAccessTargets } from "@/core/network/phone-url";
import { PWAInstallButton } from "./pwa-install-button";
import { audit } from "@/core/security/audit-log";

type LinkMode = "recommended" | "current" | "custom";

export function PhoneAccessPanel() {
  const closePanel = useShellStore((s) => s.closePanel);
  const openPanel = useShellStore((s) => s.openPanel);
  const net = useNetworkStore();

  const [currentOrigin, setCurrentOrigin] = useState("");
  const [hints, setHints] = useState<{ sharedOrigin?: string | null; lanOrigins?: string[] }>({});
  const [mode, setMode] = useState<LinkMode>("recommended");
  const [customUrl, setCustomUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [shareNote, setShareNote] = useState<string | null>(null);
  const [canNativeShare, setCanNativeShare] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setCurrentOrigin(window.location.origin);
    setCanNativeShare(typeof navigator !== "undefined" && typeof navigator.share === "function");

    let active = true;
    fetch("/api/diag", { cache: "no-store", credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { phoneHints?: { sharedOrigin?: string | null; lanOrigins?: string[] } } | null) => {
        if (active && data?.phoneHints) {
          setHints(data.phoneHints);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const resolution = useMemo(
    () => resolvePhoneAccessTargets(currentOrigin || "http://localhost:3000", hints, "/os"),
    [currentOrigin, hints]
  );

  const activeUrl = useMemo(() => {
    if (mode === "current") return resolution.currentUrl;
    if (mode === "custom") {
      const trimmed = customUrl.trim();
      return trimmed || resolution.recommendedUrl;
    }
    return resolution.recommendedUrl;
  }, [mode, customUrl, resolution]);

  const qrMatrix = useMemo(() => generateQrMatrix(activeUrl), [activeUrl]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(activeUrl);
      setCopied(true);
      setShareNote("Link copied — open it in your phone browser.");
      audit("phone", "link-copied", { ok: true });
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setShareNote("Copy unavailable — select and copy the URL directly from the box.");
    }
  };

  const shareLink = async () => {
    if (!canNativeShare) return;
    try {
      await navigator.share({
        title: "VYOM Spatial OS",
        text: "Open VYOM Spatial OS on your phone",
        url: activeUrl,
      });
      audit("phone", "native-share", { ok: true });
    } catch {
      /* user cancelled share sheet */
    }
  };

  const speedLabel = !net.online
    ? "OFFLINE"
    : net.overallRttMs !== null
      ? `${net.overallRttMs} ms · ${net.quality.toUpperCase()}`
      : "MEASURING…";

  return (
    <div
      className="modal settings-modal vyom-wide-modal"
      role="dialog"
      aria-modal="true"
      aria-label="Phone Access and Mobile Pairing"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="modal-title">
        <Smartphone size={16} />
        <span>Phone Access &amp; Mobility</span>
        <span className="vyom-meta-inline">Open VYOM on any phone, tablet, or desktop</span>
        <button type="button" className="modal-close" onClick={closePanel} aria-label="Close">
          <X size={14} />
        </button>
      </div>

      <div className="vyom-chat-scroll" style={{ maxHeight: "68vh" }}>
        <div className="phone-access-grid">
          <div className="personal-card phone-qr-card">
            <div className="personal-card-title">Scan with Phone Camera</div>
            <div className="phone-qr-frame" role="img" aria-label={`QR code for ${activeUrl}`}>
              <svg
                viewBox={`0 0 ${qrMatrix.length + 4} ${qrMatrix.length + 4}`}
                width="176"
                height="176"
                shapeRendering="crispEdges"
              >
                <rect x="0" y="0" width={qrMatrix.length + 4} height={qrMatrix.length + 4} fill="#ffffff" />
                {qrMatrix.map((row, r) =>
                  row.map((dark, c) =>
                    dark ? (
                      <rect key={`${r}-${c}`} x={c + 2} y={r + 2} width="1" height="1" fill="#04081a" />
                    ) : null
                  )
                )}
              </svg>
            </div>
            <div className="settings-hint">
              Point your iPhone or Android camera at this QR code to open VYOM directly.
            </div>
          </div>

          <div className="personal-col" style={{ flex: 1, minWidth: 0 }}>
            <div className="personal-card">
              <div className="personal-card-title">
                <Globe size={13} style={{ verticalAlign: "middle", marginRight: 6 }} />
                Phone-Reachable Link
              </div>

              <div className="vyom-btn-row" style={{ marginTop: 6, marginBottom: 6 }}>
                <button
                  type="button"
                  className={`action-btn tiny ${mode === "recommended" ? "selected" : ""}`}
                  onClick={() => {
                    setMode("recommended");
                    setShareNote(null);
                  }}
                >
                  {resolution.sharedCloudUrl ? "Shared App URL" : resolution.lanUrls.length > 0 ? "LAN Wi-Fi URL" : "Recommended URL"}
                </button>
                {resolution.currentUrl !== resolution.recommendedUrl && (
                  <button
                    type="button"
                    className={`action-btn tiny ${mode === "current" ? "selected" : ""}`}
                    onClick={() => {
                      setMode("current");
                      setShareNote(null);
                    }}
                  >
                    Dev Preview URL
                  </button>
                )}
                <button
                  type="button"
                  className={`action-btn tiny ${mode === "custom" ? "selected" : ""}`}
                  onClick={() => {
                    if (!customUrl) setCustomUrl(resolution.recommendedUrl);
                    setMode("custom");
                    setShareNote(null);
                  }}
                >
                  Custom URL
                </button>
              </div>

              <div className="personal-input-row" style={{ marginTop: 6 }}>
                <input
                  className="personal-input"
                  value={mode === "custom" ? customUrl : activeUrl}
                  readOnly={mode !== "custom"}
                  aria-label="Shareable phone URL"
                  placeholder="https://your-published-app-url/os"
                  onChange={(e) => setCustomUrl(e.target.value)}
                  onFocus={(e) => {
                    if (mode !== "custom") e.target.select();
                  }}
                />
                <button type="button" className="action-btn tiny selected" onClick={() => void copyLink()}>
                  {copied ? <Check size={12} /> : <Copy size={12} />} {copied ? "COPIED" : "COPY"}
                </button>
                {canNativeShare && (
                  <button type="button" className="action-btn tiny" onClick={() => void shareLink()}>
                    <Share2 size={12} /> SHARE
                  </button>
                )}
              </div>

              {shareNote && <div className="personal-line ok">{shareNote}</div>}

              {(resolution.isPrivateDevHost || resolution.isLoopbackHost) && (
                <div
                  className="settings-hint"
                  style={{
                    marginTop: 8,
                    display: "flex",
                    alignItems: "flex-start",
                    gap: 6,
                    color: "#ffd27a",
                  }}
                >
                  <AlertTriangle size={13} style={{ flexShrink: 0, marginTop: 2 }} />
                  <span>{resolution.reason}</span>
                </div>
              )}

              {!resolution.isPrivateDevHost && !resolution.isLoopbackHost && (
                <div className="settings-hint" style={{ marginTop: 6 }}>
                  {resolution.reason}
                </div>
              )}
            </div>

            <div className="personal-card">
              <div className="personal-card-title">Install as Phone App (PWA)</div>
              <div style={{ margin: "6px 0" }}>
                <PWAInstallButton />
              </div>
            </div>

            <div className="personal-card">
              <div className="personal-card-title">
                <Network size={13} style={{ verticalAlign: "middle", marginRight: 6 }} />
                Backend Speed &amp; Diagnostics
              </div>
              <div className="personal-line">
                Connection speed: <strong>{speedLabel}</strong>
                {net.connectionType ? ` · ${net.connectionType}` : ""}
                {net.downlinkMbps !== null ? ` · ${net.downlinkMbps} Mbps` : ""}
              </div>
              <div className="vyom-btn-row" style={{ marginTop: 8 }}>
                <button type="button" className="action-btn tiny" onClick={() => void net.measureNow()}>
                  RE-TEST LATENCY
                </button>
                <button type="button" className="action-btn tiny" onClick={() => openPanel("diagnostics")}>
                  <Activity size={12} /> SYSTEM DIAGNOSTICS
                </button>
                <button type="button" className="action-btn tiny" onClick={() => openPanel("personal")}>
                  PERSONAL WORK
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="vyom-btn-row end">
        <button type="button" className="glass-btn primary" onClick={closePanel}>
          CLOSE
        </button>
      </div>
    </div>
  );
}
