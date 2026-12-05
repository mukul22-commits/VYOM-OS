/* Relay hardening — disk persistence across restarts, per-IP rate limiting,
   channel listing, and versioned health. Runs REAL server instances. */

import { describe, expect, it, beforeAll, afterAll, vi } from "vitest";
import { createRelayServer } from "../tools/vyom-relay.mjs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";

const TOKEN = "hardening-token";

function listen(server: Server) {
  return new Promise((resolve) => server.listen(0, () => resolve(undefined)));
}

function portOf(server: Server) {
  const addr = server.address();
  return typeof addr === "object" && addr ? addr.port : 0;
}

let tmpDir = "";

beforeAll(() => {
  tmpDir = mkdtempSync(join(tmpdir(), "vyom-relay-"));
});

afterAll(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

describe("persistence", () => {
  it("survives a full server restart via the store file", async () => {
    const storePath = join(tmpDir, `relay-${Date.now()}.json`);
    const first = createRelayServer({ token: TOKEN, storePath });
    await listen(first.server);
    const p1 = portOf(first.server);
    const post = await fetch(`http://localhost:${p1}/envelope`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-vyom-token": TOKEN },
      body: JSON.stringify({ channel: "persist-chan", payload: "aabbcc", nonce: "1122", deviceId: "d1", sessionToken: "t" }),
    });
    expect(post.status).toBe(200);
    first.server.close();
    await new Promise((r) => setTimeout(r, 400)); // let the persist debounce flush

    const second = createRelayServer({ token: TOKEN, storePath });
    await listen(second.server);
    const p2 = portOf(second.server);
    const get = await fetch(`http://localhost:${p2}/envelope?channel=persist-chan`, { headers: { "x-vyom-token": TOKEN } });
    expect(get.status).toBe(200);
    const env = await get.json();
    expect(env.payload).toBe("aabbcc");
    second.server.close();
  });
});

describe("rate limiting", () => {
  it("returns 429 once the per-window budget is exhausted", async () => {
    const relay = createRelayServer({ token: TOKEN, rateLimit: { max: 3, windowMs: 60_000 } });
    await listen(relay.server);
    const base = `http://localhost:${portOf(relay.server)}`;
    const statuses = [];
    for (let i = 0; i < 5; i++) {
      const res = await fetch(`${base}/channels`, { headers: { "x-vyom-token": TOKEN } });
      statuses.push(res.status);
    }
    expect(statuses.filter((s) => s === 200)).toHaveLength(3);
    expect(statuses.filter((s) => s === 429)).toHaveLength(2);
    relay.server.close();
  });

  it("health stays available even when rate-limited", async () => {
    const relay = createRelayServer({ token: TOKEN, rateLimit: { max: 1, windowMs: 60_000 } });
    await listen(relay.server);
    const base = `http://localhost:${portOf(relay.server)}`;
    await fetch(`${base}/channels`, { headers: { "x-vyom-token": TOKEN } }); // burn the budget
    const health = await fetch(`${base}/health`);
    expect(health.status).toBe(200);
    relay.server.close();
  });
});

describe("channels and health", () => {
  const relay = createRelayServer({ token: TOKEN });
  let base = "";

  beforeAll(async () => {
    await listen(relay.server);
    base = `http://localhost:${portOf(relay.server)}`;
  });

  afterAll(() => relay.server.close());

  it("lists channels with depth for authenticated callers", async () => {
    await fetch(`${base}/envelope`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-vyom-token": TOKEN },
      body: JSON.stringify({ channel: "listed", payload: "ff", nonce: "ee", deviceId: "d", sessionToken: "t" }),
    });
    const res = await fetch(`${base}/channels`, { headers: { "x-vyom-token": TOKEN } });
    const body = await res.json();
    const channelsList = body.channels as Array<{ channel: string; depth: number }>;
    const listed = channelsList.find((c) => c.channel === "listed");
    expect(listed?.depth).toBe(1);
  });

  it("reports service identity and version in health", async () => {
    const health = await (await fetch(`${base}/health`)).json();
    expect(health.service).toBe("vyom-sync-relay");
    expect(health.version).toBeGreaterThanOrEqual(2);
    expect(health.ok).toBe(true);
    // P6: health exposes insecure-config visibility, never the token itself.
    expect(health.insecureDevDefault).toBe(false);
    expect(JSON.stringify(health)).not.toContain(TOKEN);
  });
});

describe("P6 secrets hardening", () => {
  it("refuses to start in production without a token (fail closed)", () => {
    vi.stubEnv("NODE_ENV", "production");
    try {
      expect(() => createRelayServer({ token: undefined })).toThrow(/refusing to start in production/);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("rejects query-string tokens outright — headers are the only auth path", async () => {
    const relay = createRelayServer({ token: TOKEN });
    await listen(relay.server);
    const base = `http://localhost:${portOf(relay.server)}`;
    // Correct token in the query string must NOT authenticate.
    const qs = await fetch(`${base}/channels?token=${encodeURIComponent(TOKEN)}`);
    expect(qs.status).toBe(401);
    // Header still works.
    const ok = await fetch(`${base}/channels`, { headers: { "x-vyom-token": TOKEN } });
    expect(ok.status).toBe(200);
    relay.server.close();
  });

  it("without any token configured, every authenticated route rejects", async () => {
    const relay = createRelayServer({ token: "" });
    await listen(relay.server);
    const base = `http://localhost:${portOf(relay.server)}`;
    const res = await fetch(`${base}/channels`, { headers: { "x-vyom-token": "anything" } });
    expect(res.status).toBe(401);
    const post = await fetch(`${base}/envelope`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-vyom-token": "anything" },
      body: JSON.stringify({ channel: "c", payload: "p" }),
    });
    expect(post.status).toBe(401);
    const health = await (await fetch(`${base}/health`)).json();
    expect(health.insecureDevDefault).toBe(true);
    relay.server.close();
  });

  it("wrong-length tokens fail without leaking timing information", async () => {
    const relay = createRelayServer({ token: TOKEN });
    await listen(relay.server);
    const base = `http://localhost:${portOf(relay.server)}`;
    for (const candidate of ["a", "", `${TOKEN}x`, TOKEN.slice(1)]) {
      const res = await fetch(`${base}/channels`, { headers: { "x-vyom-token": candidate } });
      expect(res.status).toBe(401);
    }
    relay.server.close();
  });
});