# VYOM AI Core — Security

Threat model and controls for the AI Core (`core/ai/**`). Companion to
`docs/AI_CORE.md` (architecture) and `docs/threat-model.md` (OS-wide model).

## Trust boundaries

- **The client is untrusted.** Prompts, "provider" preferences, and history are
  attacker-controlled input. The server treats them as hostile.
- **The model output is untrusted.** It is data, never code. Nothing in the AI
  Core executes it. `ACTION:` lines are parsed and validated by the tool layer
  (`core/ai/tools.ts`) against the OS permission matrix, and only
  `AI_REQUESTABLE` types may be proposed.
- **Provider keys are server-only.** `core/ai/providers/*` read keys from env
  vars. `app/api/ai/config` returns only booleans/limits — never secrets.

## Input defenses

| Threat | Control |
| --- | --- |
| Prompt injection via feeds/docs | `[UNTRUSTED CONTENT]` fencing + system-prompt rule; `looksLikeInjection` rejects raw jailbreak patterns before any model call |
| Oversized prompts | `MAX_PROMPT` 8,000 chars; context blocks capped (8 blocks / 12,000 chars) |
| History abuse | history window sliced to last 24 turns |

## Output defenses

| Threat | Control |
| --- | --- |
| Model echoes secrets (API keys, tokens, card numbers) | `sanitizeOutput` redaction per streamed chunk; redactions counted + audited (`output-redaction`) |
| Control characters / terminal escape tricks | `stripControlChars` on every chunk |
| Runaway output / token flooding | output cap `MAX_OUTPUT_CHARS` 64,000; overflow truncated + audited (`output-truncated`) |
| Malformed or tool-proposal spam | `extractActions` accepts only well-formed JSON with an allowed type; everything else audited (`ai-action-rejected`) |

## Provider chain defenses

- **Timeouts.** `AI_TIMEOUT_MS` (default 60 s) — the call aborts and the
  request fails; hung providers cannot hold a worker forever.
- **Retries.** `AI_MAX_RETRIES` (default 1) — only retryable failures
  (timeout/network/upstream, i.e. `AIProviderError` with `retryable: true`)
  are retried with linear backoff. `0` disables retries.
- **Fallback.** `AI_PROVIDER` picks the primary; if it fails, the *other*
  configured provider is tried once (`fallbackFrom` recorded in usage +
  audit). Only providers with an API key configured are ever attempted.
- **Provider preference is a hint.** The client may request `gemini` or
  `openai`; `isProviderId` validates it server-side and it only re-orders the
  chain. A client can never select an unconfigured provider or change limits.
- **Aborted-signal fast-fail.** Providers reject immediately when their call
  signal is already aborted; a retry never waits on a dead signal.

## Rate limiting & telemetry

- 30 requests/min/session on `/api/ai/stream`; STT relay limited separately.
- Every call settles with an audit record (`stream-complete`,
  `stream-aborted`, `output-redaction`, `output-truncated`,
  `ai-proposed-action`, `ai-action-rejected`) and in-memory usage metrics
  (token estimates, failures, duration). No PII in metrics.
- Operator-only usage report behind `VYOM_OPERATOR_ID`.

## Configuration (server-side only)

| Env var | Default | Purpose |
| --- | --- | --- |
| `AI_PROVIDER` | `gemini` | primary provider |
| `GEMINI_API_KEY` / `OPENAI_API_KEY` | — | provider keys (never exposed) |
| `GEMINI_MODEL` / `OPENAI_MODEL` | `gemini-2.0-flash` / `gpt-4o-mini` | models |
| `AI_MAX_TOKENS` | `1024` | max output tokens |
| `AI_TIMEOUT_MS` | `60000` | provider timeout |
| `AI_MAX_RETRIES` | `1` | transient-failure retries (`0` allowed) |

## Known residual risks

- Redaction is regex/heuristic-based; exotic secret formats may slip through.
  Mitigation: fenced untrusted content keeps secrets out of the prompt window.
- Token estimates, not exact provider counts.