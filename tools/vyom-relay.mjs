#!/usr/bin/env node
/* VYOM sync relay — a minimal, zero-dependency store-and-forward relay for
   opaque, mesh-sealed sync envelopes. It exists so the HTTP transport has a
   REAL endpoint to talk to. Security posture:

   - It relays ONLY opaque envelopes ({channel, payload, nonce, deviceId,
     sessionToken}). It cannot decrypt anything (no vault key, no pairing
     secret) and it does not execute, transform, or interpret payloads.
   - Every request requires the shared relay token via the x-vyom-token
     HEADER ONLY — query-string tokens are rejected outright (they leak via
     logs, proxies, and Referer headers). The token comes from
     VYOM_RELAY_TOKEN env or --token; production startup FAILS CLOSED if no
     token is configured (the old "dev-relay-token" default is gone).
   - Per-channel history is capped; there is no arbitrary proxying.
   - Optional disk persistence (--store file.json) survives restarts.
   - Token-bucket-free sliding-window rate limiting per client IP.

   Usage: node tools/vyom-relay.mjs [--port 8787] [--token <secret>]
                                    [--store relay-state.json] [--rate 240]
   Endpoints:
     GET  /health                 → {ok, service, version, channels}
     POST /envelope               → store envelope (JSON body)
     GET  /envelope?channel=<id>  → latest envelope for channel
     GET  /channels               → [{channel, depth}] (auth required)
*/

import { createServer } from "node:http";
import { readFileSync, writeFileSync, existsSync } from "node:fs";

const MAX_BODY_BYTES = 512 * 1024;
const HISTORY_PER_CHANNEL = 50;
const RELAY_VERSION = 2;

/**
 * @param {{ token?: string, storePath?: string | null, rateLimit?: { max: number, windowMs: number } | null }} [options]
 */
export function createRelayServer({
  token = process.env.VYOM_RELAY_TOKEN,
  storePath = null,
  rateLimit = { max: 240, windowMs: 60_000 },
} = {}) {
  // Fail closed (P6 / §21): no silent insecure default. Production refuses to
  // start without an explicitly configured token.
  if (!token) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("[vyom-relay] refusing to start in production without VYOM_RELAY_TOKEN (--token)");
    }
    console.warn("[vyom-relay] WARNING: running with NO relay token — dev-only; all requests rejected");
    token = "";
  }
  // Bounded rate-window map (§23): stale windows are pruned periodically so
  // the per-IP map cannot grow without limit under spoofed-source floods.
  const channels = new Map(); // channel → [envelope]

  // Load persisted state if present.
  if (storePath && existsSync(storePath)) {
    try {
      const saved = JSON.parse(readFileSync(storePath, "utf8"));
      for (const [channel, history] of Object.entries(saved.channels ?? {})) {
        channels.set(channel, history.slice(-HISTORY_PER_CHANNEL));
      }
    } catch {
      console.warn(`[vyom-relay] could not parse store file ${storePath}; starting empty`);
    }
  }

  let persistTimer = null;
  function persist() {
    if (!storePath) return;
    if (persistTimer) return; // coalesce bursts
    persistTimer = setTimeout(() => {
      persistTimer = null;
      try {
        writeFileSync(storePath, JSON.stringify({ version: RELAY_VERSION, savedAt: Date.now(), channels: Object.fromEntries(channels) }));
      } catch (err) {
        console.warn(`[vyom-relay] persist failed: ${err.message}`);
      }
    }, 200);
  }

  const rateWindows = new Map(); // ip → [timestamps]
  let lastPrune = Date.now();
  function rateLimited(ip) {
    const now = Date.now();
    if (!rateLimit) return false;
    // Periodic global prune keeps the IP map bounded.
    if (now - lastPrune > rateLimit.windowMs) {
      lastPrune = now;
      for (const [k, ts] of rateWindows) {
        const alive = ts.filter((t) => now - t < rateLimit.windowMs);
        if (alive.length === 0) rateWindows.delete(k);
        else rateWindows.set(k, alive);
      }
    }
    const window = (rateWindows.get(ip) ?? []).filter((t) => now - t < rateLimit.windowMs);
    window.push(now);
    rateWindows.set(ip, window);
    return window.length > rateLimit.max;
  }

  function authorized(req, url) {
    // Header-only auth. A token in the query string is a leak vector and is
    // rejected explicitly (not silently ignored) so misconfigurations surface.
    if (url.searchParams.has("token")) return false;
    const header = req.headers["x-vyom-token"];
    if (typeof header !== "string" || header.length === 0 || !token) return false;
    // Constant-time-ish comparison to blunt timing oracles.
    if (header.length !== token.length) return false;
    let diff = 0;
    for (let i = 0; i < header.length; i++) diff |= header.charCodeAt(i) ^ token.charCodeAt(i);
    return diff === 0;
  }

  async function readBody(req) {
    let size = 0;
    const chunks = [];
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) throw new Error("body too large");
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const ip = req.socket.remoteAddress ?? "unknown";
    const json = (code, body) => {
      res.writeHead(code, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    try {
      if (url.pathname === "/health") {
        // Never reports the token; reports whether config is insecure so
        // operators can detect a misconfigured deployment.
        return json(200, { ok: true, service: "vyom-sync-relay", version: RELAY_VERSION, channels: channels.size, insecureDevDefault: token === "" });
      }
      if (rateLimited(ip)) {
        return json(429, { error: "rate limit exceeded" });
      }
      if (!authorized(req, url)) return json(401, { error: "unauthorized" });

      if (req.method === "POST" && url.pathname === "/envelope") {
        const env = await readBody(req);
        if (!env || typeof env.channel !== "string" || typeof env.payload !== "string") {
          return json(400, { error: "invalid envelope: channel and payload required" });
        }
        const history = channels.get(env.channel) ?? [];
        history.push({ ...env, receivedAt: Date.now() });
        while (history.length > HISTORY_PER_CHANNEL) history.shift();
        channels.set(env.channel, history);
        persist();
        return json(200, { stored: true, channel: env.channel, depth: history.length });
      }

      if (req.method === "GET" && url.pathname === "/envelope") {
        const channel = url.searchParams.get("channel");
        if (!channel) return json(400, { error: "channel query parameter required" });
        const history = channels.get(channel);
        if (!history || history.length === 0) return json(404, { error: "no envelope for channel" });
        return json(200, history[history.length - 1]);
      }

      if (req.method === "GET" && url.pathname === "/channels") {
        return json(200, { channels: [...channels.entries()].map(([channel, history]) => ({ channel, depth: history.length })) });
      }

      json(404, { error: "not found — this relay only stores and forwards opaque envelopes" });
    } catch (err) {
      json(400, { error: String(err instanceof Error ? err.message : err) });
    }
  });

  return { server, channels };
}

// Direct execution entry point.
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop())) {
  const arg = (name) => {
    const i = process.argv.indexOf(name);
    return i >= 0 ? process.argv[i + 1] : undefined;
  };
  const port = Number(arg("--port") ?? 8787);
  const storePath = arg("--store") ?? null;
  const rate = arg("--rate") ? Number(arg("--rate")) : undefined;
  const token = arg("--token") ?? process.env.VYOM_RELAY_TOKEN;
  const { server } = createRelayServer({
    token,
    storePath,
    rateLimit: rate ? { max: rate, windowMs: 60_000 } : undefined,
  });
  server.listen(port, () => {
    // Token value is NEVER logged.
    console.log(`[vyom-relay] v${RELAY_VERSION} listening on http://localhost:${port} (opaque envelopes only, token=${token ? "configured" : "MISSING — all requests rejected"}${storePath ? `, persisted to ${storePath}` : ""})`);
  });
  process.on("SIGINT", () => {
    console.log("\n[vyom-relay] shutting down");
    server.close(() => process.exit(0));
  });
}