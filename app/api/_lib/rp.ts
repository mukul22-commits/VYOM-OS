/* WebAuthn relying-party configuration.
   rpID is the effective host in production; localhost in dev. */

export interface RpConfig {
  rpName: string;
  rpId: string;
  rpOrigin: string;
}

export function rpConfig(host: string, originHeader?: string | null, forwardedProto?: string | null): RpConfig {
  const primaryHost = host.split(",")[0].trim() || "localhost";
  const hostnameOnly = primaryHost.split(":")[0].toLowerCase() || "localhost";
  const rpId = process.env.VYOM_RP_ID || hostnameOnly;

  let origin = process.env.VYOM_ORIGIN;
  if (!origin && originHeader) {
    try {
      const parsed = new URL(originHeader);
      if (parsed.host.toLowerCase() === primaryHost.toLowerCase()) {
        origin = parsed.origin;
      }
    } catch {
      /* ignore invalid origin */
    }
  }
  if (!origin) {
    const isHttps =
      forwardedProto?.split(",")[0]?.trim().toLowerCase() === "https" ||
      (process.env.NODE_ENV === "production" && hostnameOnly !== "localhost" && hostnameOnly !== "127.0.0.1");
    origin = `${isHttps ? "https" : "http"}://${primaryHost}`;
  }
  return { rpName: "VYOM OS", rpId, rpOrigin: origin };
}
