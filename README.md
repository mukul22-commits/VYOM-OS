# VYOM — a spatial operating system for the intelligent, secure future.

Phase 0 + Phase 1 scaffold: security pillar, spatial engine, hand tracking, and
the glass carousel.

## Run

```bash
npm install
npm run dev        # http://localhost:3000 → /os
```

Environment (server-only secrets — see `.env.example`): `VYOM_SESSION_SECRET`,
`VYOM_INTEGRITY_KEY`, `GEMINI_API_KEY` (Phase 2). Nothing ships to the client.

## What's implemented

- **Phase 0 security pillar** — AES-256-GCM vault (Web Crypto), WebAuthn passkey
  auth + recovery-secret unlock, short-lived HttpOnly sessions, signed release
  manifest + `/api/integrity`, audit log (client + server), consent ledger,
  permission matrix, strict CSP/permissions headers, AI proxy that never holds
  a client-side key.
- **Phase 1 spatial core** — boot sequence (integrity → vault → particle glyph →
  consent gate), volumetric room (FBM fog, god rays, ~3k GPU particles), camera
  drift, ten glass cards on a Rapier kinematic rig with per-card springs and
  dynamic-drop/reclaim physics, six card states, on-device MediaPipe hand
  tracking in a Web Worker with mouse/keyboard fallback, gesture grammar
  (swipe/pinch/pull/freeze/fist/circle), selective bloom + vignette, minimal
  glass HUD with live FPS/tracking/GPU/log/security chip, adaptive quality.

## Structure

```
app/        Next.js shell, API routes (auth, ai/stream, integrity)
core/       rendering, physics, gesture-engine, animation, audio, ai, security, storage
modules/    the ten glass-carousel modules
stores/     Zustand (session, gestures, scene)
hooks/      useHandTracking, useVault, useGestureDispatcher
components/ boot + HUD
docs/       threat-model.md, security-decisions.md
```

## Security & Deployment

See [`SECURITY_ARCHITECTURE.md`](./SECURITY_ARCHITECTURE.md), [`docs/threat-model.md`](./docs/threat-model.md), and [`docs/VERCEL_DEPLOYMENT.md`](./docs/VERCEL_DEPLOYMENT.md) for Vercel environment configuration, serverless persistence requirements, verification checks, and rollback procedures. Camera/mic are never requested at boot; hand tracking is on-device; the fist gesture privacy-locks the UI; every command passes the permission matrix; AI output is never executable.
