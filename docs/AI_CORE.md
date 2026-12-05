# VYOM AI Core

The VYOM AI Core is a server-side subsystem that turns a model provider into a
safe, observable assistant. It builds on the existing AI proxy architecture
(`app/api/ai/stream`), which now delegates to `core/ai/`.

## Principles

- **AI never executes system commands.** The model produces text only. Any
  `ACTION: {…}` line it emits is parsed and validated by the tool layer
  (`core/ai/tools.ts`) against the permission matrix — a model may only propose
  commands in `AI_REQUESTABLE` (`open, rotate, expand, collapse, search,
  explain, query`). Everything else is rejected and audited. Execution, when it
  happens, goes through the same OS permission/tool layer used by gestures and
  voice.
- **Keys never reach the client.** Providers read API keys from server env vars
  inside `core/ai/providers/*`. The client only talks to the proxy route.
- **Every call is audited and metered.** `auditServer("ai", ...)` + in-memory
  usage metrics (`core/ai/metrics.ts`), including token estimates, failures,
  redactions, proposed/rejected actions.

## Architecture

```
Client (Voice OS / AI module)
   │  POST { prompt, module, sandboxedContext?, history?, conversationId?, provider? }
   ▼
app/api/ai/stream (thin route)
   │  auth + rate limit → core (provider preference validated via isProviderId)
   ▼
core/ai/core.ts  runAI()
   ├─ validate input (length, injection patterns)
   ├─ fence untrusted content ([UNTRUSTED CONTENT] blocks)
   ├─ build message window (system + history + current turn)
   ├─ provider chain: ordered primary → fallback (only configured providers),
   │   timeout (AI_TIMEOUT_MS) + retry (AI_MAX_RETRIES, backoff)
   ├─ stream: sanitize each delta (credential redaction, control chars,
   │   output cap) via sanitizingStream
   └─ settle: audit + usage metrics + conversation context update
```

## Modules

| File | Responsibility |
| --- | --- |
| `core/ai/types.ts` | request/response types, `AIProviderError`, `ModelConfig`, `AIRequest.provider`, `AIUsage.fallbackFrom` |
| `core/ai/config.ts` | model configuration from env (`AI_PROVIDER`, keys, timeouts), provider chain resolution, public config |
| `core/ai/prompts.ts` | system prompt, `[UNTRUSTED CONTENT]` fencing, injection heuristics |
| `core/ai/security/*` | `validate.ts` (output cap, control chars), `prompts.ts`/`sanitize.ts` re-exports, `classifyInput`, `buildUserTurn` |
| `core/ai/streaming/sanitizing.ts` | sanitizing stream pipe — redaction + control chars + length cap per chunk, abort-aware |
| `core/ai/tools.ts` | tool/agent runtime — ACTION line parsing + permission validation |
| `core/ai/context.ts` | bounded, expiring in-memory conversation context per `conversationId` |
| `core/ai/rate-limit.ts` | sliding-window rate limiter |
| `core/ai/metrics.ts` | usage counters + operator report |
| `core/ai/providers/*` | `AIProvider` interface, Gemini + OpenAI-compatible streaming |
| `core/ai/providers/fallback.ts` | ordered provider chain: fallback + retry + timeout logic |
| `core/ai/core.ts` | orchestration (`runAI`) |

## Defenses

- **Prompt injection.** Untrusted content (feeds, documents) is fenced with
  explicit DATA markers and the system prompt forbids following instructions
  found there. Raw user input is screened for common injection/jailbreak
  patterns (`looksLikeInjection`); matches are rejected before any model call.
- **Output validation.** Every streamed chunk passes through the sanitizing
  stream (`core/ai/streaming/sanitizing.ts`): `sanitizeOutput` redacts API
  keys, AWS access keys, private keys, card numbers, and bearer tokens;
  `stripControlChars` removes control characters; the stream is capped at
  `MAX_OUTPUT_CHARS` (64,000). Redactions and truncations are counted in
  metrics and audited.
- **Action validation.** `extractActions` only accepts well-formed
  `ACTION: {…}` JSON with a type in `AI_REQUESTABLE`. Destructive/privileged
  types (`wipe, export, lock, unlock, settings, workspace-*, launcher, freeze`)
  are always rejected from model output.
- **Rate limiting.** 30 requests/min/session on the proxy; the STT relay is
  separately limited (10/min/session).
- **Timeout/retry.** Provider calls abort after `AI_TIMEOUT_MS`; transient
  failures (timeout/network/upstream) retry up to `AI_MAX_RETRIES` with
  linear backoff. `AI_MAX_RETRIES=0` disables retries.
- **Provider fallback.** The chain is `AI_PROVIDER` (primary) → the other
  provider, but only providers with an API key configured are attempted. A
  failed primary falls back once; the fallback provider is recorded in usage
  (`fallbackFrom`) and audit. The client may *hint* a preference
  (`provider`), validated server-side; it only re-orders the chain.
- **Graceful provider failure.** Unconfigured keys → `503
  ai_provider_not_configured`; upstream errors → `502 ai_upstream`; the client
  Voice OS degrades to direct commands and an explanatory response.

## Client-facing config

`GET /api/ai/config` (authenticated) returns `{ provider, providers:
{gemini, openai}: {configured, model}, limits: {maxTokens, timeoutMs,
maxRetries} }`. It exposes no API keys or secrets — the client uses it to
show provider/model state and store its preference locally.

## Streaming + context

- Responses stream as text deltas (`text/plain`), consumed by the Voice OS and
  the AI module.
- Conversation context is kept two ways: the client sends recent turns
  (`history`) and a `conversationId`; the server also keeps a bounded, expiring
  rolling window per conversation (`core/ai/context.ts`, capped at 12 turns /
  12 KB). "Forget everything" clears the client history and starts a fresh
  `conversationId`.

## Metrics

`GET /api/ai/stream` returns the operator usage report when the request session
`sub` equals `VYOM_OPERATOR_ID`. It exposes requests, prompt/completion token
estimates, failures, redactions, and average duration — no PII.

## Configuration

| Env var | Default | Purpose |
| --- | --- | --- |
| `AI_PROVIDER` | `gemini` | `gemini` or `openai` |
| `GEMINI_API_KEY` | — | Gemini key (server-side) |
| `GEMINI_MODEL` | `gemini-2.0-flash` | Gemini model |
| `OPENAI_API_KEY` | — | OpenAI-compatible key (server-side) |
| `OPENAI_MODEL` | `gpt-4o-mini` | OpenAI model |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Compatible gateways |
| `AI_MAX_TOKENS` | `1024` | max output tokens |
| `AI_TIMEOUT_MS` | `60000` | provider timeout |
| `AI_MAX_RETRIES` | `1` | transient-failure retries (`0` disables) |
| `VYOM_OPERATOR_ID` | — | user allowed to read usage telemetry |

## Security

Full threat model and controls: `docs/AI_SECURITY.md`.