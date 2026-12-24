"use client";

/* Spatial settings — quality tier, reduced motion, notifications, environment,
   AI core provider preference, Voice OS controls, and Passkey enrollment.
   Persisted to IndexedDB / localStorage and applied live to OS stores. */

import { useEffect, useState } from "react";
import { X, KeyRound, MapPin } from "lucide-react";
import { startRegistration } from "@simplewebauthn/browser";
import { useSettingsStore } from "@/stores/settings";
import { useAiStore, type PublicAiConfig } from "@/stores/ai";
import { useShellStore } from "@/stores/shell";
import { useSessionStore } from "@/stores/session";
import { useLocationStore } from "@/stores/location";
import { useVoiceStore } from "@/core/voice/store";
import { voiceManager } from "@/core/voice/manager";
import { detectBrowserCapabilities } from "@/core/platform/capabilities";
import { audit } from "@/core/security/audit-log";
import { PWAInstallButton } from "@/components/mobile/pwa-install-button";
import type { EnvironmentId } from "@/stores/session";

const QUALITIES = [
  { id: "auto", label: "AUTO" },
  { id: "low", label: "LOW" },
  { id: "medium", label: "MED" },
  { id: "high", label: "HIGH" },
] as const;

const ENVIRONMENTS: { id: EnvironmentId; label: string }[] = [
  { id: "minimal-studio", label: "Minimal Studio" },
  { id: "dark-lab", label: "Dark Lab" },
  { id: "glass-observatory", label: "Glass Observatory" },
  { id: "industrial-command", label: "Industrial Command" },
  { id: "ocean-platform", label: "Ocean Platform" },
  { id: "fog-chamber", label: "Fog Chamber" },
];

export function SettingsPanel() {
  const settings = useSettingsStore();
  const closePanel = useShellStore((s) => s.closePanel);
  const authenticated = useSessionStore((s) => s.authenticated);
  const setAuthenticated = useSessionStore((s) => s.setAuthenticated);
  const aiConfig = useAiStore((s) => s.config);
  const aiHealth = useAiStore((s) => s.health);
  const aiLastError = useAiStore((s) => s.lastError);
  const preferredProvider = useAiStore((s) => s.preferredProvider);
  const setPreferredProvider = useAiStore((s) => s.setPreferredProvider);
  const voiceProviderId = useVoiceStore((s) => s.providerId);
  const voiceAvailability = useVoiceStore((s) => s.availability);
  const wakeEnabled = useVoiceStore((s) => s.wakeEnabled);
  const voiceLanguage = useVoiceStore((s) => s.language);
  const setVoiceLanguage = useVoiceStore((s) => s.setLanguage);
  const location = useLocationStore();
  const [passkeyUser, setPasskeyUser] = useState("vyom-operator");
  const [passkeyMsg, setPasskeyMsg] = useState<string | null>(null);
  const [registering, setRegistering] = useState(false);

  useEffect(() => {
    void useAiStore.getState().fetchConfig();
  }, []);

  const note = (action: string, detail: string) =>
    audit("settings", action, { ok: true, detail });

  const providerState = (id: "gemini" | "openai", cfg: PublicAiConfig | null) =>
    cfg?.providers[id] ?? { configured: false, model: id === "gemini" ? "gemini-4-hydrogen" : "gpt-4o-mini" };

  const registerPasskey = async () => {
    const caps = detectBrowserCapabilities();
    if (!caps.webAuthn) {
      setPasskeyMsg(caps.webAuthnReason ?? "WebAuthn passkeys are not available in this browser.");
      return;
    }
    const username = passkeyUser.trim() || "vyom-operator";
    setRegistering(true);
    setPasskeyMsg(null);
    try {
      const startRes = await fetch("/api/auth/register?step=start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username }),
      });
      const options = await startRes.json();
      if (!startRes.ok) {
        throw new Error(options.error || "Unable to initiate passkey enrollment");
      }
      const attestation = await startRegistration({ optionsJSON: options });
      const verifyRes = await fetch("/api/auth/register?step=verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...attestation, username }),
      });
      const verified = await verifyRes.json();
      if (!verifyRes.ok || !verified.verified) {
        throw new Error(verified.error || "Passkey verification failed");
      }
      setAuthenticated(true);
      note("passkey-register", username);
      setPasskeyMsg("Passkey enrolled and active.");
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      const msg =
        name === "NotAllowedError"
          ? "Passkey prompt timed out or was cancelled by the user."
          : name === "SecurityError"
            ? "Passkey blocked by origin or frame security policy."
            : err instanceof Error
              ? err.message
              : "Passkey enrollment failed.";
      setPasskeyMsg(msg);
    } finally {
      setRegistering(false);
    }
  };

  return (
    <div
      className="modal settings-modal"
      role="dialog"
      aria-modal="true"
      aria-label="VYOM Settings"
      style={{ maxHeight: "84dvh", overflowY: "auto" }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="modal-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <span>SETTINGS</span>
        <button className="modal-close" onClick={closePanel} title="Close settings" aria-label="Close settings">
          <X size={14} />
        </button>
      </div>

      <div className="settings-group">
        <div className="settings-group-label">Visual quality</div>
        <div className="quality-row">
          {QUALITIES.map((q) => (
            <button
              key={q.id}
              className={`quality-btn ${settings.quality === q.id ? "selected" : ""}`}
              onClick={() => {
                settings.setQuality(q.id);
                note("quality", q.id);
              }}
            >
              {q.label}
            </button>
          ))}
        </div>
        <div className="settings-hint">
          AUTO adapts to your machine&apos;s frame time; LOW disables bloom and
          reduces particles.
        </div>
      </div>

      <div className="settings-group">
        <div className="settings-group-label">Environment</div>
        <div className="env-row">
          {ENVIRONMENTS.map((e) => (
            <button
              key={e.id}
              className={`env-btn ${settings.environment === e.id ? "selected" : ""}`}
              onClick={() => {
                settings.setEnvironment(e.id);
                note("environment", e.id);
              }}
            >
              {e.label}
            </button>
          ))}
        </div>
      </div>

      <div className="settings-group">
        <label className="settings-row">
          <span className="settings-label">Reduced motion</span>
          <input
            type="checkbox"
            checked={!settings.motionEnabled}
            onChange={(e) => {
              settings.setMotionEnabled(!e.target.checked);
              note("motion", String(!e.target.checked));
            }}
          />
        </label>
        <label className="settings-row">
          <span className="settings-label">Notifications</span>
          <input
            type="checkbox"
            checked={settings.notificationsEnabled}
            onChange={(e) => {
              settings.setNotificationsEnabled(e.target.checked);
              note("notifications", String(e.target.checked));
            }}
          />
        </label>
        <label className="settings-row">
          <span className="settings-label">Hands-free wake word (&ldquo;Hey VYOM&rdquo;)</span>
          <input
            type="checkbox"
            checked={wakeEnabled}
            onChange={(e) => {
              voiceManager.setWakeEnabled(e.target.checked);
              note("voice-wake", String(e.target.checked));
            }}
          />
        </label>
        <label className="settings-row">
          <span className="settings-label">Voice language</span>
          <select
            className="vyom-select"
            aria-label="Voice recognition and synthesis language"
            value={voiceLanguage}
            onChange={(e) => {
              setVoiceLanguage(e.target.value);
              note("voice-language", e.target.value);
            }}
          >
            <option value="en-US">English (US)</option>
            <option value="en-GB">English (UK)</option>
            <option value="en-IN">English (India)</option>
            <option value="hi-IN">Hindi (India)</option>
            <option value="es-ES">Spanish (ES)</option>
            <option value="fr-FR">French (FR)</option>
            <option value="de-DE">German (DE)</option>
            <option value="ja-JP">Japanese (JP)</option>
          </select>
        </label>
        <div className="settings-hint">
          Voice STT engine: {voiceProviderId.toUpperCase()} · {voiceAvailability.stt ? "Ready (auto-fallback to server STT enabled)" : "Unavailable"}
        </div>
        <div className="settings-hint">
          AI Voice ID: <strong>{aiConfig?.voice?.id ?? "ibbx9zDYGvLgtYzRbqqG"}</strong> · Engine: {aiConfig?.voice?.ttsEngine ?? "gemini-3.8-flash-lite-tts"} {aiConfig?.voice?.ttsConfigured ? "(Ready)" : "(Server key pending)"} · ElevenLabs Server Key: {aiConfig?.voice?.elevenLabsConfigured ? "Configured" : "Not set (via ELEVENLABS_API_KEY env)"}
        </div>
      </div>

      <div className="settings-group">
        <div className="settings-group-label">Location Services (AI Assistant)</div>
        <label className="settings-row">
          <span className="settings-label">Share approximate location with AI Assistant</span>
          <input
            type="checkbox"
            aria-label="Enable secure geolocation for AI Assistant"
            checked={settings.geolocationEnabled}
            onChange={(e) => {
              const enabled = e.target.checked;
              settings.setGeolocationEnabled(enabled);
              location.syncWithSettings(enabled);
              note(enabled ? "geolocation-enabled" : "geolocation-disabled", enabled ? "opt-in" : "cleared");
              if (enabled) {
                void location.requestLocation();
              } else {
                location.clearLocation("disabled-in-settings");
              }
            }}
          />
        </label>
        {settings.geolocationEnabled && (
          <label className="settings-row">
            <span className="settings-label">High-accuracy GPS (off = ~1 km neighborhood privacy)</span>
            <input
              type="checkbox"
              aria-label="Enable high-accuracy geolocation precision"
              checked={location.precise}
              onChange={(e) => {
                location.setPrecise(e.target.checked);
                void location.requestLocation({ precise: e.target.checked });
              }}
            />
          </label>
        )}
        <div className="geo-status-row">
          <span className="settings-hint" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <MapPin size={12} />
            {!settings.geolocationEnabled
              ? "Disabled (Private) — location is never read or sent to the assistant."
              : location.status === "requesting"
                ? "Requesting browser geolocation permission…"
                : location.coords
                  ? `Active · ${location.coords.latitude}, ${location.coords.longitude} (${location.coords.accuracyMeters ? `±${location.coords.accuracyMeters}m` : "approx"} · ${location.coords.timezone})`
                  : location.error
                    ? location.error
                    : "Enabled — waiting to sample coordinates."}
          </span>
          {settings.geolocationEnabled && (
            <div className="vyom-btn-row">
              <button
                type="button"
                className="action-btn tiny"
                disabled={location.status === "requesting"}
                onClick={() => void location.requestLocation()}
              >
                {location.status === "requesting" ? "SAMPLING…" : "UPDATE LOCATION"}
              </button>
              <button
                type="button"
                className="action-btn tiny"
                disabled={!location.coords}
                onClick={() => location.clearLocation("manual-clear")}
              >
                CLEAR
              </button>
            </div>
          )}
        </div>
        <div className="settings-hint">
          Coordinates stay in temporary session memory only (never saved to disk) and clear immediately if you turn this off or lock your vault.
        </div>
      </div>

      <div className="settings-group">
        <div className="settings-group-label">Home Dashboard Visibility</div>
        <button
          type="button"
          className="glass-btn"
          onClick={() => useShellStore.getState().openPanel("dashboard")}
        >
          OPEN DASHBOARD CHECKBOXES BY WORK
        </button>
      </div>

      <div className="settings-group">
        <div className="settings-group-label">Phone Access &amp; App Install</div>
        <div className="vyom-btn-row" style={{ marginBottom: 6 }}>
          <PWAInstallButton />
          <button
            type="button"
            className="glass-btn"
            onClick={() => useShellStore.getState().openPanel("phone")}
          >
            OPEN PHONE LINK &amp; QR CODE
          </button>
        </div>
      </div>

      <div className="settings-group">
        <div className="settings-group-label">Passkey Security</div>
        <div className="workspace-save-row">
          <input
            className="vault-input"
            value={passkeyUser}
            onChange={(e) => setPasskeyUser(e.target.value)}
            placeholder="Operator label"
            style={{ padding: "8px 10px", fontSize: 12 }}
          />
          <button
            className="glass-btn primary"
            disabled={registering}
            onClick={() => void registerPasskey()}
            style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
          >
            <KeyRound size={14} />
            {registering ? "ENROLLING…" : "ADD PASSKEY"}
          </button>
        </div>
        <div className="settings-hint">
          Session: {authenticated ? "Authenticated" : "Local vault"}
          {passkeyMsg ? ` · ${passkeyMsg}` : ""}
        </div>
      </div>

      <div className="settings-group">
        <div className="settings-group-label">AI Core</div>
        <div className="quality-row">
          {(["gemini", "openai"] as const).map((id) => {
            const p = providerState(id, aiConfig);
            const active = aiConfig?.provider === id;
            return (
              <button
                key={id}
                className={`quality-btn ${preferredProvider === id || (!preferredProvider && active) ? "selected" : ""}`}
                disabled={!p.configured}
                title={p.configured ? p.model : "Not configured on the server (set its API key in env)"}
                onClick={() => {
                  setPreferredProvider(id);
                  note("ai-provider", id);
                }}
              >
                {id.toUpperCase()}
                {p.configured ? ` · ${p.model}` : " · OFF"}
              </button>
            );
          })}
        </div>
        <div className="settings-hint">
          {aiConfig
            ? aiHealth === "unavailable"
              ? `AI is not configured: ${aiLastError ?? "no provider key set on the server"}.`
              : `Server default: ${aiConfig.provider} · max tokens ${aiConfig.limits.maxTokens} · timeout ${aiConfig.limits.timeoutMs}ms · retries ${aiConfig.limits.maxRetries}.`
            : aiHealth === "unavailable" && aiLastError
              ? (
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                    <span>AI configuration unavailable: {aiLastError}.</span>
                    <button
                      type="button"
                      className="action-btn tiny"
                      onClick={() => void useAiStore.getState().fetchConfig(true)}
                    >
                      RETRY
                    </button>
                  </span>
                )
              : "Loading AI configuration…"}
        </div>
      </div>
    </div>
  );
}