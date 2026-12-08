import { NextResponse } from "next/server";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { getOrRefreshSession, auditServer } from "../_lib/session";
import { getRateLimitProvider } from "../_lib/rate-limit";
import { clientBucket } from "../_lib/client-ip";
import { verifySameOrigin } from "../_lib/origin";
import { hydrateServerEnv } from "../_lib/server-env";
import { getPublicAiConfig } from "@/core/ai/config";
import {
  collectServerDiagnostics,
  getPhoneReachabilityHints,
} from "@/core/diagnostics/metrics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const diagRateLimit = getRateLimitProvider(60_000, 180);

/** GET /api/diag — lightweight latency probe, phone reachability hints, and
 *  optional detailed CPU/memory/process telemetry (?details=1). */
export async function GET(req: Request) {
  if (!diagRateLimit.consume(clientBucket(req)).allowed) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  hydrateServerEnv();
  const session = await getOrRefreshSession(req).catch(() => null);
  const aiCfg = getPublicAiConfig();
  const aiConfigured = aiCfg.providers.gemini.configured || aiCfg.providers.openai.configured;
  const integrityReady = existsSync(join(process.cwd(), "public", "manifest.json"));
  const authMode: "authenticated" | "guest" = session ? "authenticated" : "guest";

  let wantDetails = false;
  try {
    const url = new URL(req.url);
    wantDetails = url.searchParams.get("details") === "1";
  } catch {
    wantDetails = false;
  }

  const host = req.headers.get("host") ?? "";
  const isLocalHost = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host);
  const rawHints = getPhoneReachabilityHints();
  const phoneHints = {
    sharedOrigin: rawHints.sharedOrigin,
    lanOrigins: isLocalHost ? rawHints.lanOrigins : [],
  };

  return NextResponse.json(
    {
      ok: true,
      ts: Date.now(),
      uptimeSec: Math.round(process.uptime()),
      services: {
        core: "ok",
        integrity: integrityReady ? "ok" : "degraded",
        ai: aiConfigured ? "ok" : "unconfigured",
        auth: authMode,
      },
      phoneHints,
      ...(wantDetails
        ? {
            diagnostics: collectServerDiagnostics({
              aiConfigured,
              integrityReady,
              authMode,
            }),
          }
        : {}),
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}

export async function POST(req: Request) {
  const csrf = verifySameOrigin(req);
  if (csrf) return csrf;

  if (!diagRateLimit.consume(clientBucket(req)).allowed) {
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  if (process.env.NODE_ENV === "production") {
    const session = await getOrRefreshSession(req);
    if (!session) {
      return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
    }
  }

  try {
    const raw = await req.text();
    // Strip control characters and newlines to prevent log injection.
    const sanitized = raw.slice(0, 2000).replace(/[\r\n\x00-\x1f\x7f]/g, " ");
    if (process.env.NODE_ENV !== "production") {
      console.log("[DIAG-PROBE]", sanitized);
    }
    auditServer("diag", "probe", { ok: true, detail: `${sanitized.length}b` });
  } catch {
    /* ignore */
  }
  return NextResponse.json({ ok: true });
}
