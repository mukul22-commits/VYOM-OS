# VYOM-OS — Vercel Production Deployment Guide

> **Important Readiness Notice:** Local/single-container builds pass cleanly, and non-live demo metrics have been removed. However, **server-side persistence (`.data/*`, `.vyom-data`) and in-memory rate limiting are not serverless-safe on Vercel**. See **Serverless Limitations & Required Infrastructure** below before promoting to public production.

## 1. Local Development

```bash
npm install
cp .env.example .env.local
# Populate required values in .env.local (never commit .env.local)
npm run dev
```

App URL: `http://localhost:3000` (redirects to `/os`).

## 2. Production Build Verification

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

Optional Playwright end-to-end verification (requires server running on port 3000):

```bash
npm run test:e2e
```

## 3. Environment Configuration (Vercel Project Settings → Environment Variables)

Configure secrets strictly inside **Vercel Dashboard → Project Settings → Environment Variables** (Production & Preview). Never commit `.env.local` or paste secret values into client-exposed (`NEXT_PUBLIC_*`) variables.

### Required for Vercel Production

| Variable | Purpose | External Setup Required |
| --- | --- | --- |
| `VYOM_SESSION_SECRET` | Random secret (`≥ 32` chars) signing `__Host-vyom_session` & WebAuthn challenge JWT cookies. Fails closed on Vercel (`VERCEL=1`) if missing/short. | Generate via `openssl rand -base64 48` |
| `VYOM_LOCKDOWN_OVERRIDE_TOKEN` | Secret phrase required to exit `locked` state. Default `"HUMAN-OVERRIDE"` is refused when `VERCEL=1`. | Generate strong secret |
| `VYOM_RP_ID` | Exact production WebAuthn Relying Party hostname (e.g., `vyom.example.com`, no protocol/port). | Match custom domain |
| `VYOM_ORIGIN` | Exact production HTTPS origin (e.g., `https://vyom.example.com`). | Match custom domain |
| `GEMINI_API_KEY` | Server-side key for `/api/ai/stream`, `/api/vision/analyze`, `/api/comms/receptionist`, and Gemini TTS. | Google AI Studio / Cloud API key |

### Recommended Production Security Variables

| Variable | Purpose |
| --- | --- |
| `VYOM_INTEGRITY_KEY` | Random secret (`≥ 32` chars) enabling HMAC-SHA256 mode on `/api/integrity` (otherwise returns `digest-only`). |
| `VYOM_REQUIRE_PASSKEY` | Set to `true` to disable remote `/api/auth/vault-bootstrap` once WebAuthn passkeys are used. |
| `VYOM_OPERATOR_ID` | Authorizes `GET /api/ai/stream` usage telemetry. |
| `VYOM_TRUST_PROXY` | Set when running behind reverse proxies if reading forwarded IPs. |
| `VYOM_TRUSTED_PROXY_COUNT` | Number of trusted proxy hops for rate-limit client IP extraction. |

### Optional Provider & Tuning Variables

| Variable | Purpose |
| --- | --- |
| `AI_PROVIDER` | Primary AI provider (`gemini` or `openai`; defaults to `gemini`). |
| `GEMINI_MODEL` | Override Gemini model ID. |
| `OPENAI_API_KEY` / `OPENAI_BASE_URL` / `OPENAI_MODEL` | Optional OpenAI fallback/primary provider. |
| `ELEVENLABS_API_KEY` / `VYOM_AI_VOICE_ID` | Optional ElevenLabs TTS (falls back to Gemini TTS when unset). |
| `VOICE_SERVER_STT_PROVIDER` / `VOICE_SERVER_STT_MODEL` | Server relay STT provider/model (`/api/voice/stt`). |
| `NEXT_PUBLIC_VOICE_STT_PROVIDER` | Client STT selection (non-secret). |
| `AI_MAX_TOKENS` / `AI_TIMEOUT_MS` / `AI_MAX_RETRIES` | AI gateway limits (defaults: `1024`, `60000`, `1`). |
| `VYOM_PBKDF2_ITERATIONS` | Client/vault PBKDF2 iteration override. |
| `VYOM_RATE_LIMIT_PROVIDER` | Defaults to `memory` (single-process only). `redis`/`postgres` require installing & wiring an adapter first. |
| `VYOM_DATA_DIR` / `VYOM_FILES_ROOT` | Filesystem paths (not durable on Vercel serverless). |

## 4. Serverless Limitations & Required Infrastructure

Do **not** treat Vercel's ephemeral filesystem as permanent storage. Before multi-user or durable public production launch, replace these local `node:fs` surfaces:

1. **WebAuthn passkeys (`app/api/_lib/credentials.ts`)** — currently reads/writes `.data/credentials.json` (fails with `EROFS` on Vercel serverless). Replace with Postgres, Neon, Supabase, or KV store.
2. **Remote vault claim pinning (`app/api/_lib/vault-claim.ts`)** — currently writes `.data/vault-claim.json` (fails with `EROFS`). Replace with atomic conditional insert (`NX` / unique DB constraint).
3. **Server audit log tail (`app/api/_lib/audit-file.ts`, `app/api/diag/logs/route.ts`)** — currently appends to `.data/audit.ndjson` (silently dropped on read-only FS). Replace with structured log drain or DB table.
4. **Sandboxed agent files API (`app/api/agents/files/route.ts`, `core/security/file-sandbox.ts`)** — defaults to `.data/files`. Back with object storage (e.g., S3/R2/Vercel Blob) or disable on serverless.
5. **Enterprise persistence (`core/enterprise/persistence.ts`)** — defaults to `.vyom-data`. Back with durable database.
6. **Distributed rate limiter (`app/api/_lib/rate-limit.ts`)** — defaults to in-memory `Map` per serverless instance. Wire Redis/Upstash KV or Postgres rate limiting for cross-instance enforcement.

## 5. Exact Vercel Deployment Commands

```bash
# 1. Install Vercel CLI (if not installed globally)
npm i -g vercel

# 2. Authenticate and link project (interactive)
vercel login
vercel link

# 3. Deploy preview first (do not jump straight to --prod)
vercel

# 4. After verifying preview smoke checks, promote to production
vercel --prod
```

## 6. Post-Deployment Verification Checklist

- [ ] `GET /` redirects to `/os` (`307`/`308`) and `GET /os` loads `200` on browser refresh.
- [ ] `GET /api/diag` returns `200` with `Cache-Control: no-store`.
- [ ] `GET /api/auth/me` returns `200 { authenticated: false }` before login.
- [ ] Unauthenticated `GET /api/diag/logs` and `POST /api/vision/analyze` return `401`.
- [ ] `GET /api/integrity` returns `mode: "hmac"` (when `VYOM_INTEGRITY_KEY` is configured).
- [ ] Response headers include `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` so MediaPipe threaded WASM loads cleanly.
- [ ] Static assets under `/mediapipe/*` (`42 MB`) and `/assets/wallpapers/*` (`5.3 MB`) load with `200`.
- [ ] AI streaming (`POST /api/ai/stream`), Vision (`POST /api/vision/analyze`), Receptionist (`POST /api/comms/receptionist`), and Voice TTS/STT work with valid credentials.
- [ ] Verify responsive layouts at `375px`, `768px`, `1024px`, and `1440px` across Chrome, Safari/iOS, and Firefox.

## 7. Known Limitations

- `stocks`, `weather`, `news`, `instagram`, and `sports` modules (`live: false` in `modules/registry.ts`) have no live external API providers wired; they show honest unconfigured notices while keeping local watchlist/topic/location/reminder workflows active.
- `Enterprise & Organization` panel operates as an in-memory client-side sandbox demo with an ephemeral CSPRNG session password (not backed by a multi-tenant production database).
- Client vault (`IndexedDB`, AES-256-GCM) is browser/origin-local only; there is no cross-device cloud vault sync.
- Hand tracking (`public/mediapipe/`, `42 MB`) and real voice/microphone behavior require manual testing on real devices and browsers (especially iOS Safari).

## 8. Rollback Procedure

1. Open **Vercel Dashboard → Project → Deployments**.
2. Locate the previous known-good production deployment.
3. Select **⋯ → Promote to Production** (or run `vercel rollback` via CLI).
4. Verify `GET /os` and `GET /api/diag` return `200`.
