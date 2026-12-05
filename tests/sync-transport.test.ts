/* Sync transports — the real HTTP transport client against a mocked endpoint,
   and a full roundtrip against an actual vyom-relay server instance running
   on an ephemeral port. */

import { describe, expect, it, beforeAll, afterAll, vi } from "vitest";
import { vault } from "../core/security/vault";
import { createHttpTransport, httpTransport, sealPayload } from "../core/sync/engine";
import { createRelayServer } from "../tools/vyom-relay.mjs";
import type { SyncEnvelope } from "../core/sync/types";

const SECRET = "sync transport secret 11";
const TOKEN = "test-relay-token";

const envelope: SyncEnvelope = {
  channel: "vyom-mesh-test",
  payload: "cafebabe",
  nonce: "00112233",
  deviceId: "dev-test",
  sessionToken: "tok-1",
};

beforeAll(async () => {
  await vault.wipe();
  await vault.create(SECRET);
});

afterAll(() => {
  vi.restoreAllMocks();
});

describe("createHttpTransport — configuration", () => {
  it("refuses to be created without a valid endpoint and token", () => {
    expect(() => createHttpTransport("", TOKEN)).toThrow(/endpoint/);
    expect(() => createHttpTransport("ftp://nope", TOKEN)).toThrow(/http\(s\)/);
    expect(() => createHttpTransport("http://localhost:8787", "")).toThrow(/token/);
  });

  it("the default httpTransport stays unconfigured and refuses", async () => {
    await expect(httpTransport.send(envelope)).rejects.toThrow(/not connected/);
  });
});

describe("createHttpTransport — real client behavior (mocked endpoint)", () => {
  it("posts sealed envelopes and echoes them on success", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify({ stored: true }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const transport = createHttpTransport("http://localhost:9999/", TOKEN);
    const echoed = await transport.send(envelope);
    expect(echoed.payload).toBe(envelope.payload);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const call = fetchMock.mock.calls[0]!;
    const url = call[0];
    const init = call[1]!;
    expect(url).toBe("http://localhost:9999/envelope"); // trailing slash normalized
    const headers = init.headers as Record<string, string>;
    expect(init.method).toBe("POST");
    expect(headers["x-vyom-token"]).toBe(TOKEN);
    expect(JSON.parse(String(init.body)).channel).toBe(envelope.channel);
    vi.unstubAllGlobals();
  });

  it("surfaces relay refusals as typed errors", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 })));
    const transport = createHttpTransport("http://localhost:9999", "wrong-token");
    await expect(transport.send(envelope)).rejects.toThrow(/status 401/);
    vi.unstubAllGlobals();
  });

  it("reports unreachable endpoints honestly", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("ECONNREFUSED");
    }));
    const transport = createHttpTransport("http://localhost:9999", TOKEN);
    await expect(transport.send(envelope)).rejects.toThrow(/unreachable/);
    vi.unstubAllGlobals();
  });
});

describe("vyom-relay — real server roundtrip", () => {
  const relay = createRelayServer({ token: TOKEN });
  let baseUrl = "";

  beforeAll(async () => {
    await new Promise((resolve) => {
      relay.server.listen(0, () => resolve(undefined));
    });
    const addr = relay.server.address();
    baseUrl = `http://localhost:${typeof addr === "object" && addr ? addr.port : 0}`;
  });

  afterAll(() => {
    relay.server.close();
  });

  it("exposes health without auth", async () => {
    const res = await fetch(`${baseUrl}/health`);
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.service).toBe("vyom-sync-relay");
  });

  it("rejects envelope operations without the token", async () => {
    const res = await fetch(`${baseUrl}/envelope`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(envelope),
    });
    expect(res.status).toBe(401);
  });

  it("stores and forwards opaque envelopes end-to-end", async () => {
    // seal a real payload with the vault key, then ship it through the relay
    const sealed = await sealPayload("relay roundtrip message", envelope.channel);
    const liveEnvelope: SyncEnvelope = { ...envelope, payload: sealed.payload, nonce: sealed.nonce };
    const post = await fetch(`${baseUrl}/envelope`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-vyom-token": TOKEN },
      body: JSON.stringify(liveEnvelope),
    });
    expect(post.status).toBe(200);
    expect((await post.json()).stored).toBe(true);

    const get = await fetch(`${baseUrl}/envelope?channel=${envelope.channel}`, { headers: { "x-vyom-token": TOKEN } });
    expect(get.status).toBe(200);
    const received = await get.json();
    expect(received.payload).toBe(sealed.payload);
    expect(received.nonce).toBe(sealed.nonce);

    // the receiving side can open it with the vault key
    const opened = await vault.decrypt({ ciphertext: hexToBytes(received.payload), iv: hexToBytes(received.nonce) }, envelope.channel);
    expect(opened).toBe("relay roundtrip message");
  });

  it("404s unknown channels instead of guessing", async () => {
    const res = await fetch(`${baseUrl}/envelope?channel=never-posted`, { headers: { "x-vyom-token": TOKEN } });
    expect(res.status).toBe(404);
  });
});

function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(hex.length / 2) as Uint8Array<ArrayBuffer>;
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}