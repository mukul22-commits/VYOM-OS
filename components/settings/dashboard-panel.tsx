"use client";

/* Dashboard Customizer — groups all optional dock buttons, telemetry widgets,
   and security badges into checkboxes organized by work category, keeping
   Home clean with only 3D glass cards + essential basics by default. */

import { LayoutGrid, RotateCcw, X } from "lucide-react";
import { DASHBOARD_GROUPS } from "@/core/settings/settings";
import { useSettingsStore } from "@/stores/settings";
import { useShellStore } from "@/stores/shell";
import { audit } from "@/core/security/audit-log";

export function DashboardPanel() {
  const closePanel = useShellStore((s) => s.closePanel);
  const dashboard = useSettingsStore((s) => s.dashboard);
  const setDashboardFlag = useSettingsStore((s) => s.setDashboardFlag);
  const setDashboardGroup = useSettingsStore((s) => s.setDashboardGroup);
  const resetDashboardMinimal = useSettingsStore((s) => s.resetDashboardMinimal);

  const enabledCount = Object.values(dashboard).filter(Boolean).length;

  return (
    <div
      className="modal settings-modal vyom-wide-modal"
      onClick={(e) => e.stopPropagation()}
      role="dialog"
      aria-label="Home Dashboard Checkboxes by Work"
    >
      <div className="modal-title">
        <LayoutGrid size={16} />
        <span>HOME DASHBOARD CONTROLS</span>
        <span className="vyom-meta-inline">{enabledCount} optional widgets shown</span>
        <button className="modal-close" onClick={closePanel} aria-label="Close">
          <X size={14} />
        </button>
      </div>

      <div className="vyom-toolbar">
        <div className="settings-hint">
          Home always shows the 3D Glass Cards and core essentials (Clock, AI Assistant, Calls/Comms, Apps, Mic). Check items below to display extra controls on Home.
        </div>
        <button
          className="action-btn tiny"
          onClick={() => {
            resetDashboardMinimal();
            audit("settings", "dashboard-reset-minimal", { ok: true });
          }}
        >
          <RotateCcw size={12} /> MINIMAL HOME
        </button>
      </div>

      <div className="vyom-chat-scroll" style={{ maxHeight: "62vh" }}>
        <div className="vyom-policy-grid">
          {DASHBOARD_GROUPS.map((group) => {
            const allChecked = group.items.every((it) => dashboard[it.key]);
            return (
              <div key={group.id} className="personal-card" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                  <div className="personal-card-title" style={{ marginBottom: 0 }}>
                    {group.title}
                  </div>
                  <button
                    className="action-btn tiny"
                    onClick={() => {
                      setDashboardGroup(group.id, !allChecked);
                      audit("settings", `dashboard-group:${group.id}:${!allChecked}`, { ok: true });
                    }}
                  >
                    {allChecked ? "HIDE GROUP" : "SHOW GROUP"}
                  </button>
                </div>
                <div className="settings-hint">{group.summary}</div>
                {group.items.map((item) => (
                  <label
                    key={item.key}
                    className="settings-row"
                    style={{ borderTop: "1px solid rgba(122,162,255,0.1)", padding: "7px 0" }}
                  >
                    <span style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                      <span className="settings-label" style={{ fontSize: 12 }}>
                        {item.label}
                      </span>
                      <span className="settings-hint" style={{ fontSize: 10.5 }}>
                        {item.work}
                      </span>
                    </span>
                    <input
                      type="checkbox"
                      checked={dashboard[item.key]}
                      onChange={(e) => {
                        setDashboardFlag(item.key, e.target.checked);
                        audit("settings", `dashboard:${item.key}:${e.target.checked}`, { ok: true });
                      }}
                    />
                  </label>
                ))}
              </div>
            );
          })}
        </div>
      </div>

      <div className="vyom-btn-row end">
        <button className="glass-btn primary" onClick={closePanel}>
          DONE
        </button>
      </div>
    </div>
  );
}
