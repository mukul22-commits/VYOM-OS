import { NextResponse } from "next/server";
import { getOrRefreshSession, auditServer } from "../../_lib/session";
import { verifySameOrigin } from "../../_lib/origin";
import { hydrateServerEnv } from "../../_lib/server-env";
import { runAI, type AuditFn } from "@/core/ai/core";
import { SlidingRateLimit } from "@/core/ai/rate-limit";
import { AIProviderError } from "@/core/ai/types";
import { isProviderId } from "@/core/ai/config";
import { report } from "@/core/ai/metrics";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_PROMPT = 8_000;
const rateLimit = new SlidingRateLimit(60_000, 30); // 30 req / min / session

interface StreamRequest {
  prompt: string;
  module?: string;
  sandboxedContext?: { source: string; untrusted: boolean; text: string }[];
  history?: { role: "user" | "assistant"; content: string }[];
  conversationId?: string;
  provider?: string;
}

export async function POST(req: Request) {
  hydrateServerEnv();
  const csrf = verifySameOrigin(req);
  if (csrf) return csrf;

  const session = await getOrRefreshSession(req);
  if (!session) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  const auditKey = session.sub;
  if (!rateLimit.consume(auditKey)) {
    auditServer("ai", "rate-limited", { ok: false });
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const body = (await req.json().catch(() => null)) as StreamRequest | null;
  if (!body || typeof body.prompt !== "string") {
    return NextResponse.json({ error: "invalid_schema" }, { status: 400 });
  }
  if (body.prompt.length > MAX_PROMPT) {
    return NextResponse.json({ error: "prompt_too_large" }, { status: 413 });
  }

  const audit: AuditFn = (source, action, opts) => auditServer(source, action, opts);

  try {
    const { stream } = await runAI(
      {
        prompt: body.prompt,
        module: body.module,
        sandboxedContext: body.sandboxedContext,
        history: body.history,
        conversationId: body.conversationId,
        provider: isProviderId(body.provider) ? body.provider : undefined,
      },
      { auditKey, audit }
    );

    auditServer("ai", "stream-started", { ok: true, detail: body.module ?? "general" });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    if (err instanceof AIProviderError) {
      auditServer("ai", `error:${err.kind}`, { ok: false, detail: err.message });
      const status =
        err.kind === "not-configured"
          ? 503
          : err.kind === "rate-limit"
            ? 429
            : err.kind === "bad-request"
              ? 400
              : err.kind === "output-invalid"
                ? 400
                : 502;
      return NextResponse.json(
        { error: status === 503 ? "ai_provider_not_configured" : `ai_${err.kind}` },
        { status }
      );
    }
    auditServer("ai", "stream-failed", { ok: false, detail: String(err) });
    return NextResponse.json({ error: "ai_stream_failed" }, { status: 502 });
  }
}

/** Operator telemetry — in-memory usage summary (no PII). */
export async function GET(req: Request) {
  const session = await getOrRefreshSession(req);
  if (!session || session.sub !== process.env.VYOM_OPERATOR_ID) {
    return NextResponse.json({ error: "unauthorized" }, { status: 403 });
  }
  return NextResponse.json({ usage: report(session.sub) });
}