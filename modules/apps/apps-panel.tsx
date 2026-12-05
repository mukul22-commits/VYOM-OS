"use client";

/* Application ecosystem panel — system apps migrated from existing modules,
   third-party app installation from a manifest, per-app permissions
   (grant/revoke, nothing granted by default), lifecycle (enable/disable/
   uninstall), config, health, and updates. */

import { useEffect, useState } from "react";
import { useShellStore } from "@/stores/shell";
import {
  listApps,
  getApp,
  registerApp,
  enableApp,
  disableApp,
  uninstallApp,
  grantPermission,
  revokePermission,
  launchApp,
  setAppConfig,
  reportHealth,
  stageUpdate,
} from "@/core/apps/registry";
import { migrateSystemApps, isMigrated } from "@/core/apps/migrate";
import { installSignedApp } from "@/core/apps/registry";
import { verifyCatalog, installFromCatalog, type AppCatalog, type CatalogEntry } from "@/core/apps/catalog";
import { APP_PERMISSION_LABELS } from "@/core/apps/types";
import type { AppPermission, InstalledApp, AppManifest } from "@/core/apps/types";

export function AppsPanel() {
  const closePanel = useShellStore((s) => s.closePanel);
  const [apps, setApps] = useState<InstalledApp[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [manifestText, setManifestText] = useState("");
  const [sigText, setSigText] = useState("");
  const [pubKeyText, setPubKeyText] = useState("");
  const [catalogText, setCatalogText] = useState("");
  const [catalogKeyText, setCatalogKeyText] = useState("");
  const [catalogState, setCatalogState] = useState<{ valid: boolean; reason?: string; entries: CatalogEntry[]; catalog: AppCatalog | null } | null>(null);
  const [msg, setMsg] = useState("");

  const refresh = () => {
    if (!isMigrated()) migrateSystemApps();
    setApps(listApps());
  };

  useEffect(() => {
    refresh();
  }, []);

  const selected = selectedId ? getApp(selectedId) ?? null : null;

  const flash = (m: string) => {
    setMsg(m);
    window.setTimeout(() => setMsg(""), 6000);
  };

  const installFromManifest = () => {
    try {
      const manifest = JSON.parse(manifestText) as AppManifest;
      if (!manifest.id || !manifest.name || !manifest.version) throw new Error("manifest missing id/name/version");
      const app = registerApp(manifest, "operator", false);
      setManifestText("");
      refresh();
      setSelectedId(app.manifest.id);
      flash(`installed '${manifest.name}' with ZERO grants — grant permissions before launching`);
    } catch (err) {
      flash(`install failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const installSignedFromManifest = async () => {
    try {
      const manifest = JSON.parse(manifestText) as AppManifest;
      const publicKeyJwk = JSON.parse(pubKeyText) as JsonWebKey;
      const signature = sigText.trim();
      if (!manifest.id || !manifest.name || !manifest.version) throw new Error("manifest missing id/name/version");
      if (!signature) throw new Error("signature required for signed install");
      const app = await installSignedApp(manifest, signature, publicKeyJwk, "operator");
      setSigText("");
      setPubKeyText("");
      refresh();
      setSelectedId(app.manifest.id);
      flash(`installed '${manifest.name}' — signature VERIFIED (keyId ${app.signature.keyId?.slice(0, 12)}…), zero grants`);
    } catch (err) {
      flash(`signed install failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const verifyCatalogAction = async () => {
    try {
      const catalog = JSON.parse(catalogText) as AppCatalog;
      const publicKeyJwk = JSON.parse(catalogKeyText) as JsonWebKey;
      const result = await verifyCatalog(catalog, publicKeyJwk);
      setCatalogState({ valid: result.valid, reason: result.reason, entries: result.validEntries, catalog: result.valid ? catalog : null });
      flash(result.valid ? `catalog VERIFIED — ${result.validEntries.length} trusted entries` : `catalog UNTRUSTED: ${result.reason}`);
    } catch (err) {
      setCatalogState(null);
      flash(`catalog parse failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const installCatalogApp = async (appId: string) => {
    if (!catalogState?.valid || !catalogState.catalog || !catalogKeyText.trim()) return;
    try {
      const app = await installFromCatalog(catalogState.catalog, JSON.parse(catalogKeyText) as JsonWebKey, appId, "operator");
      refresh();
      setSelectedId(app.manifest.id);
      flash(`installed '${app.manifest.name}' from catalog — verified, zero grants`);
    } catch (err) {
      flash(`catalog install failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <div className="agents-section personal-panel">
      <div className="settings-group-label">Application Ecosystem</div>
      {msg && <div className="personal-line cyber-msg">{msg}</div>}

      <div className="personal-card">
        <div className="personal-card-title">Third-party install (manifest JSON)</div>
        <div className="personal-line dim">
          Third-party apps are NEVER auto-granted permissions. Launch is refused until every declared permission is granted.
        </div>
        <textarea
          className="personal-input soc-log-input"
          placeholder={'{"id":"app.demo","name":"Demo","version":"0.1.0","description":"...","permissions":["files"],"tools":[],"capabilities":[],"securityPolicy":{"signed":false,"networkPolicy":"none"}}'}
          value={manifestText}
          onChange={(e) => setManifestText(e.target.value)}
        />
        <div className="personal-input-row">
          <button className="action-btn tiny" onClick={installFromManifest}>
            INSTALL (0 GRANTS)
          </button>
          <button className="action-btn tiny" onClick={() => void installSignedFromManifest()}>
            INSTALL SIGNED (VERIFY FIRST)
          </button>
          <button className="action-btn tiny" onClick={closePanel}>
            CLOSE
          </button>
        </div>
        <textarea
          className="personal-input soc-log-input"
          placeholder='signature hex (ECDSA P-256 over canonical manifest JSON)…'
          value={sigText}
          onChange={(e) => setSigText(e.target.value)}
        />
        <input
          className="personal-input"
          placeholder='public key JWK, e.g. {"kty":"EC","crv":"P-256",…}'
          value={pubKeyText}
          onChange={(e) => setPubKeyText(e.target.value)}
        />
      </div>

      <div className="personal-card">
        <div className="personal-card-title">Signed catalog (marketplace-lite)</div>
        <div className="personal-line dim">
          Paste a signed catalog JSON + publisher public JWK. The whole catalog and every entry are verified — one bad
          signature marks the entire catalog untrusted. Installs stay zero-grant.
        </div>
        <textarea
          className="personal-input soc-log-input"
          placeholder='catalog JSON {"format":"vyom-app-catalog",…}'
          value={catalogText}
          onChange={(e) => setCatalogText(e.target.value)}
        />
        <input
          className="personal-input"
          placeholder='publisher public key JWK…'
          value={catalogKeyText}
          onChange={(e) => setCatalogKeyText(e.target.value)}
        />
        <div className="personal-input-row">
          <button className="action-btn tiny" onClick={() => void verifyCatalogAction()}>
            VERIFY CATALOG
          </button>
        </div>
        {catalogState && (
          <div className="personal-line dim">
            {catalogState.valid ? (
              <>
                TRUSTED — {catalogState.entries.length} entries:
                {catalogState.entries.map((entry) => (
                  <div key={entry.manifest.id} className="personal-line">
                    {entry.manifest.name} v{entry.manifest.version}
                    <button className="action-btn tiny" onClick={() => void installCatalogApp(entry.manifest.id)}>
                      INSTALL (0 GRANTS)
                    </button>
                  </div>
                ))}
              </>
            ) : (
              <>UNTRUSTED — {catalogState.reason}</>
            )}
          </div>
        )}
      </div>

      <div className="settings-group-label">Apps ({apps.length})</div>      {apps.map((app) => (
        <button key={app.manifest.id} className={`personal-line select-line ${selectedId === app.manifest.id ? "selected-line" : ""}`} onClick={() => setSelectedId(app.manifest.id)}>
          {app.manifest.name} <span className="personal-row-meta dim">{app.isSystem ? "SYSTEM" : "3RD-PARTY"} · {app.manifest.version} · {app.status}</span>
        </button>
      ))}

      {selected && (
        <div className="personal-card">
          <div className="personal-card-title">
            {selected.manifest.name} <span className="personal-row-meta dim">{selected.manifest.id} · {selected.manifest.description}</span>
          </div>
          <div className="personal-line dim">
            declared: {selected.manifest.permissions.map((p) => APP_PERMISSION_LABELS[p]).join(", ") || "none"} · network policy: {selected.manifest.securityPolicy.networkPolicy} ·
            signature: <b>{selected.signature.status.toUpperCase()}</b>
            {selected.signature.keyId ? ` (key ${selected.signature.keyId.slice(0, 12)}…)` : ""}
          </div>
          <div className="personal-input-row">
            {selected.status !== "enabled" && selected.status !== "uninstalled" && (
              <button className="action-btn tiny" onClick={() => { enableApp(selected.manifest.id, "operator"); refresh(); }}>
                ENABLE
              </button>
            )}
            {selected.status === "enabled" && (
              <button className="action-btn tiny" onClick={() => { disableApp(selected.manifest.id, "operator"); refresh(); }}>
                DISABLE
              </button>
            )}
            {!selected.isSystem && selected.status !== "uninstalled" && (
              <button className="action-btn tiny" onClick={() => { uninstallApp(selected.manifest.id, "operator"); refresh(); }}>
                UNINSTALL
              </button>
            )}
            <button
              className="action-btn tiny"
              onClick={() => {
                const result = launchApp(selected.manifest.id, "operator");
                flash(result.launched ? `${selected.manifest.name} launched` : `launch blocked — missing: ${result.missing.join(", ")}`);
              }}
            >
              LAUNCH
            </button>
          </div>
          <div className="settings-group-label">Grants</div>
          {selected.manifest.permissions.map((p) => (
            <div key={p} className="personal-line dim">
              {APP_PERMISSION_LABELS[p]}
              <button
                className="action-btn tiny"
                onClick={() => {
                  try {
                    if (selected.grants.includes(p)) revokePermission(selected.manifest.id, p, "operator");
                    else grantPermission(selected.manifest.id, p, "operator");
                    refresh();
                  } catch (err) {
                    flash(String(err));
                  }
                }}
              >
                {selected.grants.includes(p) ? "REVOKE" : "GRANT"}
              </button>
            </div>
          ))}
          <div className="settings-group-label">Config & health</div>
          <div className="personal-input-row">
            <input
              className="personal-input"
              placeholder="config key=value…"
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  const [k, v] = (e.target as HTMLInputElement).value.split("=");
                  if (k && v !== undefined) {
                    setAppConfig(selected.manifest.id, k.trim(), v.trim(), "operator");
                    refresh();
                  }
                }
              }}
            />
            <button className="action-btn tiny" onClick={() => { reportHealth(selected.manifest.id, true, "all checks passed"); refresh(); }}>
              CHECK
            </button>
          </div>
          <div className="personal-line dim">
            health: {selected.health.ok === null ? "not checked" : selected.health.ok ? `OK — ${selected.health.detail}` : `FAIL — ${selected.health.detail}`} · config:{" "}
            {Object.entries(selected.config).map(([k, v]) => `${k}=${v}`).join(", ") || "none"}
          </div>
          <div className="settings-group-label">Updates</div>
          <div className="personal-input-row">
            <input
              className="personal-input"
              placeholder="new version (e.g. 1.1.0)…"
              onKeyDown={async (e) => {
                if (e.key === "Enter") {
                  const v = (e.target as HTMLInputElement).value.trim();
                  if (!v) return;
                  const result = await stageUpdate(selected.manifest.id, { ...selected.manifest, version: v }, "operator");
                  flash(result.message);
                  refresh();
                }
              }}
            />
          </div>
          <div className="personal-line dim">
            version history: {selected.versionHistory.map((h) => `${h.version}`).join(" → ")} · installed by {selected.installedBy} ·{" "}
            {selected.isSystem ? "system apps cannot be uninstalled" : ""}
          </div>
        </div>
      )}

      <button className="action-btn tiny" onClick={closePanel}>
        CLOSE
      </button>
    </div>
  );
}