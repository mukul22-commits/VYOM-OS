"use client";

/* Shell overlays — mounts the launcher / dashboard checkboxes / module-app /
   workspaces / settings / agents / module panels based on the shell store.
   Enforces modal focus restoration and Escape-to-close for WCAG 2.2 AA. */

import { useEffect, useRef } from "react";
import { useShellStore } from "@/stores/shell";
import { Launcher } from "@/components/launcher/launcher";
import { WorkspacePanel } from "@/components/workspaces/workspace-panel";
import { SettingsPanel } from "@/components/settings/settings-panel";
import { DashboardPanel } from "@/components/settings/dashboard-panel";
import { ModuleWorkspacePanel } from "@/components/apps/module-workspace-panel";
import { AgentPanel } from "@/components/agents/agent-panel";
import { AssistantPanel } from "@/components/ai/assistant-panel";
import { AssistantControlDock } from "@/components/ai/assistant-control-dock";
import { CommsPanel } from "@/modules/comms/comms-panel";
import { PersonalPanel } from "@/modules/personal/personal-panel";
import { MemoryPanel } from "@/modules/memory/memory-panel";
import { CyberPanel } from "@/modules/cyber/cyber-panel";
import { SocPanel } from "@/modules/soc/soc-panel";
import { DfirPanel } from "@/modules/dfir/dfir-panel";
import { ThreatIntelPanel } from "@/modules/threat-intelligence/ti-panel";
import { VisionPanel } from "@/modules/vision/vision-panel";
import { DeveloperPanel } from "@/modules/developer/developer-panel";
import { AppsPanel } from "@/modules/apps/apps-panel";
import { DistributedPanel } from "@/modules/distributed/distributed-panel";
import { XrPanel } from "@/modules/xr/xr-panel";
import { EnterprisePanel } from "@/modules/enterprise/enterprise-panel";
import { AutonomyPanel } from "@/modules/autonomy/autonomy-panel";
import { SecurityPanel } from "@/modules/security/security-panel";
import { DiagnosticsPanel } from "@/components/diagnostics/diagnostics-panel";
import { PhoneAccessPanel } from "@/components/mobile/phone-access-panel";

export function Overlays() {
  const panel = useShellStore((s) => s.panel);
  const closePanel = useShellStore((s) => s.closePanel);
  const overlayRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (panel === "none") {
      if (restoreFocusRef.current?.isConnected) {
        restoreFocusRef.current.focus();
      } else {
        document.querySelector<HTMLButtonElement>("[data-vyom-core-toggle]")?.focus();
      }
      restoreFocusRef.current = null;
      return;
    }

    if (!restoreFocusRef.current && document.activeElement instanceof HTMLElement
      && document.activeElement !== document.body) {
      restoreFocusRef.current = document.activeElement;
    }

    const focusFirst = requestAnimationFrame(() => {
      const root = overlayRef.current;
      if (!root) return;
      if (root.contains(document.activeElement) && document.activeElement !== root) return;
      const focusable = root.querySelector<HTMLElement>(
        "input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex='-1'])"
      );
      focusable?.focus();
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closePanel();
        return;
      }
      if (e.key === "Tab") {
        const root = overlayRef.current;
        if (!root) return;
        const nodes = Array.from(
          root.querySelectorAll<HTMLElement>(
            "input:not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])"
          )
        ).filter((el) => el.offsetParent !== null);
        if (nodes.length === 0) return;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        if (e.shiftKey && (document.activeElement === first || !root.contains(document.activeElement))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      cancelAnimationFrame(focusFirst);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [panel, closePanel]);

  if (panel === "none") return <AssistantControlDock />;

  const onBackdropClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target === e.currentTarget) closePanel();
  };

  return (
    <div ref={overlayRef} className="modal-overlay" role="presentation" onClick={onBackdropClick}>
      {panel === "assistant" && <AssistantPanel />}
      {panel === "comms" && <CommsPanel />}
      {panel === "launcher" && <Launcher />}
      {panel === "dashboard" && <DashboardPanel />}
      {panel === "module-app" && <ModuleWorkspacePanel />}
      {panel === "workspaces" && <WorkspacePanel />}
      {panel === "settings" && <SettingsPanel />}
      {panel === "agents" && <AgentPanel />}
      {panel === "personal" && <PersonalPanel />}
      {panel === "memory" && <MemoryPanel />}
      {panel === "cyber" && <CyberPanel />}
      {panel === "soc" && <SocPanel />}
      {panel === "dfir" && <DfirPanel />}
      {panel === "threat-intel" && <ThreatIntelPanel />}
      {panel === "vision" && <VisionPanel />}
      {panel === "developer" && <DeveloperPanel />}
      {panel === "apps" && <AppsPanel />}
      {panel === "distributed" && <DistributedPanel />}
      {panel === "xr" && <XrPanel />}
      {panel === "enterprise" && <EnterprisePanel />}
      {panel === "autonomy" && <AutonomyPanel />}
      {panel === "security" && <SecurityPanel />}
      {panel === "diagnostics" && <DiagnosticsPanel />}
      {panel === "phone" && <PhoneAccessPanel />}
    </div>
  );
}
