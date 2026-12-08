/* Phone URL resolver — prevents "Not Found" errors when scanning QR codes or
   pasting links onto a phone by preferring publicly reachable shared URLs
   over private dev sandboxes or loopback localhost addresses. */

export interface PhoneAccessResolution {
  recommendedUrl: string;
  sharedCloudUrl: string | null;
  lanUrls: string[];
  currentUrl: string;
  isPrivateDevHost: boolean;
  isLoopbackHost: boolean;
  reason: string;
}

export function deriveSharedCloudOrigin(origin: string): string | null {
  try {
    const u = new URL(origin);
    if (u.hostname.startsWith("ais-dev-")) {
      u.hostname = u.hostname.replace(/^ais-dev-/, "ais-pre-");
      return u.origin;
    }
    return null;
  } catch {
    return null;
  }
}

export function normalizeTargetPath(path = "/os"): string {
  const clean = path.trim() || "/os";
  return clean.startsWith("/") ? clean : `/${clean}`;
}

export function resolvePhoneAccessTargets(
  currentOrigin: string,
  hints?: { sharedOrigin?: string | null; lanOrigins?: string[] },
  path = "/os"
): PhoneAccessResolution {
  const targetPath = normalizeTargetPath(path);
  let safeOrigin = currentOrigin.trim();
  try {
    safeOrigin = new URL(safeOrigin).origin;
  } catch {
    safeOrigin = "";
  }

  let hostname = "";
  try {
    hostname = safeOrigin ? new URL(safeOrigin).hostname : "";
  } catch {
    hostname = "";
  }

  const isLoopbackHost =
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname === "[::1]";
  const isPrivateDevHost = hostname.startsWith("ais-dev-");

  const derivedShared = safeOrigin ? deriveSharedCloudOrigin(safeOrigin) : null;
  const serverShared = hints?.sharedOrigin
    ? deriveSharedCloudOrigin(hints.sharedOrigin) ?? hints.sharedOrigin
    : null;
  const sharedOrigin = derivedShared ?? serverShared;

  const sharedCloudUrl = sharedOrigin ? `${sharedOrigin.replace(/\/$/, "")}${targetPath}` : null;
  const lanUrls = (hints?.lanOrigins ?? [])
    .filter((o) => /^https?:\/\//i.test(o))
    .map((o) => `${o.replace(/\/$/, "")}${targetPath}`);
  const currentUrl = safeOrigin ? `${safeOrigin}${targetPath}` : targetPath;

  if (isPrivateDevHost && sharedCloudUrl) {
    return {
      recommendedUrl: sharedCloudUrl,
      sharedCloudUrl,
      lanUrls,
      currentUrl,
      isPrivateDevHost: true,
      isLoopbackHost: false,
      reason:
        "Switched from private dev preview URL to the Shared App URL so your phone does not hit a 404 Not Found error. Make sure the app is shared/published first.",
    };
  }

  if (isLoopbackHost) {
    if (sharedCloudUrl) {
      return {
        recommendedUrl: sharedCloudUrl,
        sharedCloudUrl,
        lanUrls,
        currentUrl,
        isPrivateDevHost: false,
        isLoopbackHost: true,
        reason:
          "Localhost is unreachable from a phone. Using the Shared App URL instead (ensure the app is published/shared).",
      };
    }
    if (lanUrls.length > 0) {
      return {
        recommendedUrl: lanUrls[0],
        sharedCloudUrl: null,
        lanUrls,
        currentUrl,
        isPrivateDevHost: false,
        isLoopbackHost: true,
        reason:
          "Switched from localhost to your device's Wi-Fi/LAN IP so phones on the same network can open it.",
      };
    }
    return {
      recommendedUrl: currentUrl,
      sharedCloudUrl: null,
      lanUrls: [],
      currentUrl,
      isPrivateDevHost: false,
      isLoopbackHost: true,
      reason:
        "You are on localhost — phones cannot reach 127.0.0.1. Paste your LAN IP or published HTTPS URL below.",
    };
  }

  return {
    recommendedUrl: currentUrl,
    sharedCloudUrl,
    lanUrls,
    currentUrl,
    isPrivateDevHost: false,
    isLoopbackHost: false,
    reason: "Using the active public HTTPS address — ready to scan or open on your phone.",
  };
}
