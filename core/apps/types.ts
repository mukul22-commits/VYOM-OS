/* App ecosystem types — manifests, grants, lifecycle. The security rule is
   explicit: third-party apps get NOTHING by default. System apps receive
   explicit grants at registration (audited, visible, revocable). */

export type AppPermission =
  | "mic"
  | "camera"
  | "screen"
  | "files"
  | "network"
  | "credentials"
  | "ai"
  | "cyber-tools"
  | "storage"
  | "notifications";

export const APP_PERMISSION_LABELS: Record<AppPermission, string> = {
  mic: "Microphone",
  camera: "Camera",
  screen: "Screen capture",
  files: "Files",
  network: "Network",
  credentials: "Credentials",
  ai: "AI access",
  "cyber-tools": "Cyber tools",
  storage: "Storage",
  notifications: "Notifications",
};

export interface AppManifest {
  id: string;
  name: string;
  version: string;
  description: string;
  /** Declared permissions — never auto-granted. */
  permissions: AppPermission[];
  /** Tool capabilities this app declares (e.g. "search", "run-tests"). */
  tools: string[];
  storage?: { maxBytes?: number; scoped: boolean };
  capabilities: string[];
  securityPolicy: {
    /** Third-party apps are never signed; system apps are. */
    signed: boolean;
    publisher?: string;
    networkPolicy: "none" | "own-origin" | "restricted";
  };
}

export type AppStatus = "installed" | "enabled" | "disabled" | "uninstalled";

export type SignatureStatus = "verified" | "invalid" | "unsigned";

export interface InstalledApp {
  manifest: AppManifest;
  installedAt: number;
  installedBy: string;
  status: AppStatus;
  isSystem: boolean;
  grants: AppPermission[];
  health: { lastCheck: number | null; ok: boolean | null; detail: string };
  config: Record<string, string>;
  versionHistory: { version: string; appliedAt: number }[];
  /** Manifest signature state — verified apps require signed updates. */
  signature: { status: SignatureStatus; keyId?: string; verifiedAt?: number };
}

export interface PermissionGrant {
  appId: string;
  permission: AppPermission;
  grantedAt: number;
  grantedBy: string;
  revokedAt?: number;
}