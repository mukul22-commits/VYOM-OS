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
  if (!Array.isArray(session.scopes) || !session.scopes.includes("ai")) {
    auditServer("ai", "scope-denied", { ok: false });
    return NextResponse.json({ error: "insufficient_scope" }, { status: 403 });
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

  if (body.history !== undefined) {
    if (!Array.isArray(body.history) || body.history.length > 24) {
      return NextResponse.json({ error: "invalid_history" }, { status: 400 });
    }
    for (const h of body.history) {
      if (
        !h ||
        typeof h !== "object" ||
        (h.role !== "user" && h.role !== "assistant") ||
        typeof h.content !== "string" ||
        h.content.length > MAX_PROMPT
      ) {
        return NextResponse.json({ error: "invalid_history" }, { status: 400 });
      }
    }
  }

  if (body.sandboxedContext !== undefined) {
    if (!Array.isArray(body.sandboxedContext) || body.sandboxedContext.length > 8) {
      return NextResponse.json({ error: "invalid_context" }, { status: 400 });
    }
    for (const b of body.sandboxedContext) {
      if (
        !b ||
        typeof b !== "object" ||
        typeof b.source !== "string" ||
        b.source.length > 120 ||
        typeof b.text !== "string" ||
        b.text.length > 12_000
      ) {
        return NextResponse.json({ error: "invalid_context" }, { status: 400 });
      }
    }
  }

  const safeModule =
    typeof body.module === "string" && /^[a-z0-9_-]{1,40}$/i.test(body.module)
      ? body.module
      : undefined;
  const safeConversationId =
    typeof body.conversationId === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(body.conversationId)
      ? body.conversationId
      : undefined;
  const safeContext = body.sandboxedContext?.map((b) => ({
    source: b.source,
    untrusted: true,
    text: b.text,
  }));

  const audit: AuditFn = (source, action, opts) => auditServer(source, action, opts);

  try {
    const { stream } = await runAI(
      {
        prompt: body.prompt,
        module: safeModule,
        sandboxedContext: safeContext,
        history: body.history,
        conversationId: safeConversationId,
        provider: isProviderId(body.provider) ? body.provider : undefined,
      },
      { auditKey, audit }
    );

    auditServer("ai", "stream-started", { ok: true, detail: safeModule ?? "general" });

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