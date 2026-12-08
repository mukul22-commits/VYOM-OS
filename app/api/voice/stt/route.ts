import { NextResponse } from "next/server";
import { getOrRefreshSession, auditServer } from "../../_lib/session";
import { verifySameOrigin } from "../../_lib/origin";
import { hydrateServerEnv } from "../../_lib/server-env";
import { SlidingRateLimit } from "@/core/ai/rate-limit";
import { AIProviderError } from "@/core/ai/types";
import { createServerSTTProvider } from "@/core/voice/server/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_AUDIO_BYTES = 8 * 1024 * 1024;
const rateLimit = new SlidingRateLimit(60_000, 10); // 10 uploads / min / session

const ALLOWED_AUDIO_MIMES = new Set([
  "",
  "audio/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/aac",
  "audio/flac",
  "video/webm",
]);

function baseMime(raw: string): string {
  return raw.split(";")[0].trim().toLowerCase();
}

/** Cloud STT relay supporting Gemini & Whisper while keeping API keys server-side. */
export async function POST(req: Request) {
  hydrateServerEnv();
  const csrf = verifySameOrigin(req);
  if (csrf) return csrf;

  const session = await getOrRefreshSession(req);
  if (!session) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  if (!Array.isArray(session.scopes) || !session.scopes.includes("voice")) {
    auditServer("voice", "stt-scope-denied", { ok: false });
    return NextResponse.json({ error: "insufficient_scope" }, { status: 403 });
  }
  if (!rateLimit.consume(session.sub)) {
    auditServer("voice", "stt-rate-limited", { ok: false });
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const provider = createServerSTTProvider();
  if (!provider) {
    auditServer("voice", "stt-not-configured", { ok: false });
    return NextResponse.json({ error: "stt_not_configured" }, { status: 503 });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "invalid_schema" }, { status: 400 });
  }
  const file = form.get("audio");
  if (!(file instanceof Blob)) {
    return NextResponse.json({ error: "invalid_schema" }, { status: 400 });
  }
  const mime = baseMime(file.type);
  if (!ALLOWED_AUDIO_MIMES.has(mime)) {
    return NextResponse.json({ error: "unsupported_audio_type" }, { status: 415 });
  }
  if (file.size === 0) {
    return NextResponse.json({ transcript: "" });
  }
  if (file.size > MAX_AUDIO_BYTES) {
    return NextResponse.json({ error: "audio_too_large" }, { status: 413 });
  }

  try {
    const { transcript } = await provider.transcribe(file, file.type);
    auditServer("voice", "stt-transcribed", { ok: true, detail: `${mime || "audio"} ${Math.round(file.size / 1024)}kb` });
    return NextResponse.json({ transcript });
  } catch (err) {
    if (err instanceof AIProviderError) {
      auditServer("voice", `stt-error:${err.kind}`, { ok: false, detail: err.kind });
      return NextResponse.json(
        { error: "stt_provider_error", detail: err.kind },
        { status: err.status === 429 ? 429 : 502 }
      );
    }
    const reason = err instanceof Error ? err.name : "error";
    auditServer("voice", "stt-failed", { ok: false, detail: reason });
    return NextResponse.json({ error: "stt_failed" }, { status: 502 });
  }
}