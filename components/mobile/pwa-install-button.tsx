"use client";

import { useState } from "react";
import { Download, Smartphone, X } from "lucide-react";
import { usePWAInstall } from "@/hooks/use-pwa";

export function PWAInstallButton({ compact = false }: { compact?: boolean }) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return compact ? null : (
      <div className="personal-line dim">Installed on this device (standalone mode active).</div>
    );
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        className={compact ? "action-btn tiny selected" : "glass-btn primary"}
        onClick={() => void install()}
        style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
      >
        <Download size={13} />
        <span>INSTALL VYOM APP</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          className={compact ? "action-btn tiny" : "glass-btn primary"}
          onClick={() => setShowIOSGuide(true)}
          style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
        >
          <Smartphone size={13} />
          <span>ADD TO IPHONE HOME</span>
        </button>

        {showIOSGuide && (
          <div className="modal-overlay" onClick={() => setShowIOSGuide(false)}>
            <div
              className="modal"
              role="dialog"
              aria-modal="true"
              aria-label="Install VYOM on iPhone or iPad"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="modal-title">
                <Smartphone size={15} />
                <span>INSTALL ON IPHONE / IPAD</span>
                <button
                  type="button"
                  className="modal-close"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Close"
                >
                  <X size={14} />
                </button>
              </div>
              <div className="modal-sub">
                1. Open this link in <strong>Safari</strong> on your iPhone or iPad.
                <br />
                2. Tap the <strong>Share</strong> icon in Safari&apos;s toolbar.
                <br />
                3. Tap <strong>Add to Home Screen</strong> to launch VYOM full-screen like a native app.
              </div>
              <div className="modal-actions">
                <button type="button" className="glass-btn primary" onClick={() => setShowIOSGuide(false)}>
                  DONE
                </button>
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  return compact ? null : (
    <div className="personal-line dim">
      Open this URL in Chrome, Edge, or Safari on your phone and choose &ldquo;Install app&rdquo; or &ldquo;Add to Home Screen&rdquo;.
    </div>
  );
}
