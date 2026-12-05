/* Phase 16 — XR types. The desktop experience is the permanent fallback and
   default: every XR capability here is additive and explicitly activated.
   Nothing in this module pretends a headset exists when it does not. */

export type DisplayMode = "desktop" | "vr" | "ar" | "mr";

export type QualityTier = "minimal" | "low" | "medium" | "high" | "ultra";

export const QUALITY_TIERS: QualityTier[] = ["minimal", "low", "medium", "high", "ultra"];

export interface DeviceCapabilities {
  webxrSupported: boolean;
  immersiveVr: boolean;
  immersiveAr: boolean;
  gpuRenderer: string;
  deviceMemoryGb: number | null;
  cpuCores: number | null;
  detectedAt: number;
}

export type WindowKind = "panel" | "monitor" | "viz" | "notification-anchor";

/** A window floating in space. Positions are meters, right-handed Y-up. */
export interface SpatialWindow {
  id: string;
  title: string;
  kind: WindowKind;
  position: [number, number, number];
  size: [number, number];
  rotationY: number;
  workspaceId: string;
  minimized: boolean;
  createdAt: number;
}

export interface VirtualMonitor {
  id: string;
  label: string;
  resolution: [number, number];
  position: [number, number, number];
  curvature: number; // 0 flat … 1 strong
  sourcePanelId: string;
  createdAt: number;
}

export interface SpatialWorkspace {
  id: string;
  name: string;
  windowIds: string[];
  active: boolean;
  createdAt: number;
}

export type NotificationPriority = "low" | "normal" | "critical";

export interface SpatialNotification {
  id: string;
  title: string;
  body: string;
  priority: NotificationPriority;
  createdAt: number;
  expiresAt: number;
  acknowledged: boolean;
}

export interface DisplayModeDecision {
  mode: DisplayMode;
  reason: string;
}
