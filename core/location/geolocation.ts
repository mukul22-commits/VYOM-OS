/* Secure, privacy-minimized browser geolocation helpers.
   Coordinates are only acquired when explicitly enabled in System Settings,
   never persisted to disk/localStorage/IndexedDB, and rounded to ~1.1 km
   neighborhood precision by default to protect operator privacy. */

export interface MinimizedCoordinates {
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  timezone: string;
  capturedAt: number;
}

export type GeolocationStatus =
  | "disabled"
  | "idle"
  | "requesting"
  | "ready"
  | "denied"
  | "unavailable"
  | "error";

export function roundCoordinate(value: number, decimals = 2): number {
  const factor = 10 ** Math.max(0, Math.min(4, Math.floor(decimals)));
  return Math.round(value * factor) / factor;
}

export function isGeolocationPolicyBlocked(): boolean {
  if (typeof document === "undefined") return false;
  const doc = document as Document & {
    featurePolicy?: { allowsFeature?: (f: string) => boolean };
    permissionsPolicy?: { allowsFeature?: (f: string) => boolean };
  };
  try {
    if (doc.permissionsPolicy?.allowsFeature?.("geolocation") === false) return true;
    if (doc.featurePolicy?.allowsFeature?.("geolocation") === false) return true;
  } catch {
    /* ignore */
  }
  return false;
}

export function isGeolocationSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    window.isSecureContext &&
    typeof navigator !== "undefined" &&
    Boolean(navigator.geolocation?.getCurrentPosition)
  );
}

export function readCurrentPosition(precise = false): Promise<MinimizedCoordinates> {
  return new Promise((resolve, reject) => {
    if (!isGeolocationSupported()) {
      reject(new Error("Geolocation requires HTTPS (or localhost) and browser support."));
      return;
    }
    if (isGeolocationPolicyBlocked()) {
      reject(new Error("Geolocation permission blocked by embedded frame policy."));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const decimals = precise ? 4 : 2;
        const timezone =
          typeof Intl !== "undefined"
            ? Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
            : "UTC";
        resolve({
          latitude: roundCoordinate(pos.coords.latitude, decimals),
          longitude: roundCoordinate(pos.coords.longitude, decimals),
          accuracyMeters: Number.isFinite(pos.coords.accuracy)
            ? Math.round(pos.coords.accuracy)
            : null,
          timezone,
          capturedAt: pos.timestamp || Date.now(),
        });
      },
      (err) => {
        const msg =
          err.code === 1
            ? "Location permission denied by browser or frame policy."
            : err.code === 2
              ? "Device location is currently unavailable."
              : "Location lookup timed out.";
        reject(new Error(msg));
      },
      {
        enableHighAccuracy: precise,
        timeout: 8_000,
        maximumAge: 120_000,
      }
    );
  });
}
