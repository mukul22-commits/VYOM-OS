"use client";

/* Workspace manager — save the current spatial layout under a name, load a
   saved workspace back into the scene, delete old ones. Layouts persist in
   IndexedDB (non-secret spatial state; the vault is not involved). */

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { useWorkspaceStore } from "@/stores/workspace";
import { useNotificationStore } from "@/stores/notifications";
import { useSettingsStore } from "@/stores/settings";
import { useShellStore } from "@/stores/shell";
import { audit } from "@/core/security/audit-log";

export function WorkspacePanel() {
  const closePanel = useShellStore((s) => s.closePanel);
  const { workspaces, hydrated, refresh, saveCurrent, load, remove } = useWorkspaceStore();
  const push = useNotificationStore((s) => s.push);
  const autosave = useSettingsStore((s) => s.autosaveWorkspace);
  const setAutosave = useSettingsStore((s) => s.setAutosaveWorkspace);
  const [name, setName] = useState("");

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const onSave = async () => {
    const ws = await saveCurrent(name);
    if (ws) {
      setName("");
      audit("workspace", `saved:${ws.name}`, { ok: true });
      push("success", "WORKSPACE SAVED", ws.name);
    }
  };

  const onLoad = async (id: string, wsName: string) => {
    const ok = await load(id);
    audit("workspace", `loaded:${wsName}`, { ok });
    push(ok ? "success" : "warn", ok ? "WORKSPACE LOADED" : "LOAD FAILED", wsName);
  };

  const onDelete = async (id: string, wsName: string) => {
    await remove(id);
    audit("workspace", `deleted:${wsName}`, { ok: true });
    push("info", "WORKSPACE DELETED", wsName);
  };

  return (
    <div className="modal workspace-modal">
      <div className="modal-title">
        <span>SPATIAL WORKSPACES</span>
        <button className="modal-close" onClick={closePanel} title="Close workspaces" aria-label="Close">
          <X size={14} />
        </button>
      </div>
      <div className="modal-sub">
        Save the current rig angle, open module, and environment — restore them
        any time. Data stays in this browser.
      </div>

      <div className="workspace-save-row">
        <input
          className="vault-input"
          placeholder="Workspace name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void onSave();
          }}
        />
        <button className="glass-btn primary" onClick={() => void onSave()}>
          SAVE
        </button>
      </div>

      <div className="workspace-list">
        {!hydrated && <div className="launcher-empty">loading…</div>}
        {hydrated && workspaces.length === 0 && (
          <div className="launcher-empty">no saved workspaces yet</div>
        )}
        {workspaces.map((ws) => (
          <div key={ws.id} className="workspace-item">
            <div className="workspace-meta">
              <span className="workspace-name">{ws.name}</span>
              <span className="workspace-time">
                {new Date(ws.updatedAt).toLocaleString([], {
                  month: "short",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
            </div>
            <div className="workspace-actions">
              <button className="glass-btn" onClick={() => void onLoad(ws.id, ws.name)}>
                LOAD
              </button>
              <button className="glass-btn danger" onClick={() => void onDelete(ws.id, ws.name)}>
                DELETE
              </button>
            </div>
          </div>
        ))}
      </div>

      <label className="settings-row">
        <span className="settings-label">Autosave layout</span>
        <input
          type="checkbox"
          checked={autosave}
          onChange={(e) => setAutosave(e.target.checked)}
        />
      </label>
    </div>
  );
}