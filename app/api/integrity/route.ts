import { createHmac, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextResponse } from "next/server";
import { auditServer } from "../_lib/session";
import { getRateLimitProvider } from "../_lib/rate-limit";
import { clientBucket } from "../_lib/client-ip";

export const runtime = "nodejs";

const MIN_KEY_BYTES = 32;
const integrityRateLimit = getRateLimitProvider(60_000, 60);

/**
 * GET /api/integrity — returns the server-computed SHA-256 digest of the
 * release manifest (and HMAC signature when VYOM_INTEGRITY_KEY is configured).
 */
export async function GET(req: Request) {
  if (!integrityRateLimit.consume(clientBucket(req)).allowed) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  try {
    const manifestPath = join(process.cwd(), "public", "manifest.json");
    const raw = readFileSync(manifestPath, "utf8");
    const digest = createHash("sha256").update(raw).digest("hex");
    const key = process.env.VYOM_INTEGRITY_KEY;
    if (key && key.length >= MIN_KEY_BYTES) {
      const signature = createHmac("sha256", key).update(digest).digest("hex");
      return NextResponse.json({ digest, signature, mode: "hmac" });
    }
    auditServer("integrity", "digest-only", { ok: true });
    return NextResponse.json({ digest, signature: null, mode: "digest-only" });
  } catch {
    auditServer("integrity", "manifest-unreadable", { ok: false });
    return NextResponse.json({ error: "manifest_unavailable" }, { status: 500 });
  }
}
