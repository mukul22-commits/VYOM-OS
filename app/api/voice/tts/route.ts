import { GoogleGenAI } from "@google/genai";
import { NextResponse } from "next/server";
import { getOrRefreshSession, auditServer } from "../../_lib/session";
import { verifySameOrigin } from "../../_lib/origin";
import { hydrateServerEnv } from "../../_lib/server-env";
import { resolveGeminiApiKey, resolveVoiceId } from "@/core/ai/config";
import { SlidingRateLimit } from "@/core/ai/rate-limit";
import { sanitizeOutput } from "@/core/ai/sanitize";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const rateLimit = new SlidingRateLimit(60_000, 30);
const MAX_TTS_CHARS = 1_000;
const GEMINI_VOICES = ["Kore", "Puck", "Charon", "Fenrir", "Zephyr"] as const;

interface TTSPayload {
  text?: string;
  voiceId?: string;
  style?: string;
}

function sanitizeVoiceId(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  return /^[a-zA-Z0-9_-]{3,64}$/.test(trimmed) ? trimmed : "";
}

function pickGeminiVoice(voiceId: string): (typeof GEMINI_VOICES)[number] {
  if ((GEMINI_VOICES as readonly string[]).includes(voiceId)) {
    return voiceId as (typeof GEMINI_VOICES)[number];
  }
  // Keep ibbx9zDYGvLgtYzRbqqG consistently paired with Kore (warm/clear assistant voice)
  if (voiceId === "ibbx9zDYGvLgtYzRbqqG") return "Kore";
  let hash = 0;
  for (let i = 0; i < voiceId.length; i++) {
    hash = (hash * 31 + voiceId.charCodeAt(i)) >>> 0;
  }
  return GEMINI_VOICES[hash % GEMINI_VOICES.length];
}

/** Server-side Text-to-Speech endpoint supporting Voice ID ibbx9zDYGvLgtYzRbqqG
 *  (ElevenLabs when ELEVENLABS_API_KEY is set, otherwise Gemini 3.8 TTS v1beta). */
export async function POST(req: Request) {
  hydrateServerEnv();
  const csrf = verifySameOrigin(req);
  if (csrf) return csrf;

  const session = await getOrRefreshSession(req);
  if (!session) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  if (!Array.isArray(session.scopes) || !session.scopes.includes("voice")) {
    auditServer("voice", "tts-scope-denied", { ok: false });
    return NextResponse.json({ error: "insufficient_scope" }, { status: 403 });
  }
  if (!rateLimit.consume(session.sub)) {
    auditServer("voice", "tts-rate-limited", { ok: false });
    return NextResponse.json({ error: "rate_limited" }, { status: 429 });
  }

  const body = (await req.json().catch(() => null)) as TTSPayload | null;
  if (!body || typeof body.text !== "string" || body.text.trim().length === 0) {
    return NextResponse.json({ error: "invalid_schema" }, { status: 400 });
  }

  const cleanText = sanitizeOutput(body.text.trim().slice(0, MAX_TTS_CHARS), []);
  const voiceId = sanitizeVoiceId(body.voiceId) || resolveVoiceId();
  const elevenKey = process.env.ELEVENLABS_API_KEY;

  if (elevenKey) {
    try {
      const upstream = await fetch(
        `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`,
        {
          method: "POST",
          signal: AbortSignal.timeout(12_000),
          headers: {
            "xi-api-key": elevenKey,
            "Content-Type": "application/json",
            Accept: "audio/mpeg",
          },
          body: JSON.stringify({
            text: cleanText,
            model_id: "eleven_multilingual_v2",
            voice_settings: { stability: 0.48, similarity_boost: 0.78 },
          }),
        }
      );

      if (upstream.ok) {
        const buf = Buffer.from(await upstream.arrayBuffer());
        auditServer("voice", "tts-synthesized", {
          ok: true,
          detail: `elevenlabs:${voiceId}:${buf.byteLength}b`,
        });
        return NextResponse.json({
          audioBase64: buf.toString("base64"),
          mimeType: "audio/mpeg",
          voiceId,
          engine: "elevenlabs",
        });
      }
      auditServer("voice", "tts-elevenlabs-fallback", {
        ok: false,
        detail: `status:${upstream.status}`,
      });
    } catch (err) {
      auditServer("voice", "tts-elevenlabs-error", {
        ok: false,
        detail: err instanceof Error ? err.name : "error",
      });
    }
  }

  const geminiKey = resolveGeminiApiKey();
  if (!geminiKey) {
    auditServer("voice", "tts-not-configured", { ok: false });
    return NextResponse.json({ error: "tts_not_configured" }, { status: 503 });
  }

  try {
    const ai = new GoogleGenAI({
      apiKey: geminiKey,
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });

    const voiceName = pickGeminiVoice(voiceId);
    const cleanedStyle =
      typeof body.style === "string"
        ? body.style
            .replace(/[\u0000-\u001f\u007f]/g, " ")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 120)
        : "";
    const style = cleanedStyle || "Warm, articulate personal assistant";

    const ttsModels = ["gemini-3.8-flash-lite-tts", "gemini-3.8-flash-tts"] as const;
    let inline: { data?: string; mimeType?: string } | undefined;
    let usedModel: string = ttsModels[0];

    for (const ttsModel of ttsModels) {
      try {
        const response = await ai.models.generateContent({
          model: ttsModel,
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: cleanText,
                  speechMetadata: { style },
                },
              ],
            },
          ],
          config: {
            responseModalities: ["AUDIO"],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
          },
        });

        const partInline = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
        if (partInline?.data) {
          inline = partInline;
          usedModel = ttsModel;
          break;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (ttsModel !== ttsModels[ttsModels.length - 1] && /503|UNAVAILABLE|404/i.test(msg)) {
          continue;
        }
        throw err;
      }
    }

    if (!inline?.data) {
      return NextResponse.json({ error: "tts_empty_audio" }, { status: 502 });
    }

    auditServer("voice", "tts-synthesized", {
      ok: true,
      detail: `gemini-tts:${usedModel}:${voiceId}->${voiceName}`,
    });
    return NextResponse.json({
      audioBase64: inline.data,
      mimeType: inline.mimeType || "audio/wav",
      voiceId,
      engine: usedModel,
    });
  } catch (err) {
    auditServer("voice", "tts-failed", { ok: false, detail: String(err) });
    return NextResponse.json({ error: "tts_failed" }, { status: 502 });
  }
}
