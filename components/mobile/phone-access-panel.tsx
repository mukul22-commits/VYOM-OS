"use client";

/* Phone Access & Remote Mobility Panel — lets the operator open VYOM from any
   phone or device via direct share URL, offline-generated scannable QR code,
   one-tap native Share/Copy, PWA home-screen installation, and Mesh pairing. */

import { useEffect, useMemo, useState } from "react";
import { Check, Copy, Globe, Network, Share2, Smartphone, X } from "lucide-react";
import { useShellStore } from "@/stores/shell";
import { useNetworkStore } from "@/stores/network";
import { generateQrMatrix } from "@/core/network/qr";
import { PWAInstallButton } from "./pwa-install-button";
import { audit } from "@/core/security/audit-log";

export function PhoneAccessPanel() {
  const closePanel = useShellStore((s) => s.closePanel);
  const openPanel = useShellStore((s) => s.openPanel);
  const net = useNetworkStore();

  const [phoneUrl, setPhoneUrl] = useState("/os");
  const [copied, setCopied] = useState(false);
  const [shareNote, setShareNote] = useState<string | null>(null);
  const [canNativeShare, setCanNativeShare] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setPhoneUrl(`${window.location.origin}/os`);
    setCanNativeShare(typeof navigator !== "undefined" && typeof navigator.share === "function");
  }, []);

  const qrMatrix = useMemo(() => generateQrMatrix(phoneUrl), [phoneUrl]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(phoneUrl);
      setCopied(true);
      setShareNote("Link copied — open it on your phone browser.");
      audit("phone", "link-copied", { ok: true });
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setShareNote("Copy unavailable — copy the URL directly from the box.");
    }
  };

  const shareLink = async () => {
    if (!canNativeShare) return;
    try {
      await navigator.share({
        title: "VYOM Spatial OS",
        text: "Open VYOM Spatial OS on your phone",
        url: phoneUrl,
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
        <span>PHONE ACCESS &amp; MOBILITY</span>
        <span className="vyom-meta-inline">Use VYOM anywhere on phone, tablet &amp; desktop</span>
        <button type="button" className="modal-close" onClick={closePanel} aria-label="Close">
          <X size={14} />
        </button>
      </div>

      <div className="vyom-chat-scroll" style={{ maxHeight: "68vh" }}>
        <div className="phone-access-grid">
          <div className="personal-card phone-qr-card">
            <div className="personal-card-title">Scan with Phone Camera</div>
            <div className="phone-qr-frame" role="img" aria-label={`QR code for ${phoneUrl}`}>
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
              Point your iPhone or Android camera at the QR code to launch VYOM OS directly.
            </div>
          </div>

          <div className="personal-col" style={{ flex: 1, minWidth: 0 }}>
            <div className="personal-card">
              <div className="personal-card-title">
                <Globe size={13} style={{ verticalAlign: "middle", marginRight: 6 }} />
                Direct Mobile Link
              </div>
              <div className="personal-input-row" style={{ marginTop: 6 }}>
                <input
                  className="personal-input"
                  value={phoneUrl}
                  readOnly
                  aria-label="Shareable phone URL"
                  onFocus={(e) => e.target.select()}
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
              <div className="settings-hint">
                Works from any network on HTTPS. On your phone, unlock with your Vault recovery secret or enroll a mobile passkey in SET.
              </div>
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
                Backend Speed &amp; Multi-Device Sync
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
                <button type="button" className="action-btn tiny" onClick={() => openPanel("personal")}>
                  PERSONAL WORK
                </button>
                <button type="button" className="action-btn tiny" onClick={() => openPanel("distributed")}>
                  MESH SYNC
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
