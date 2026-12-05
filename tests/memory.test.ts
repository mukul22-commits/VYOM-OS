import { describe, expect, it, beforeEach } from "vitest";
import { vault } from "../core/security/vault";
import { memoryStore } from "../core/memory/store";
import { ingest, ingestDocument, chunkContent } from "../core/memory/pipeline";
import { retrieve, contextPack } from "../core/retrieval";
import { registerKnowledgeSource, recordProvenance, provenanceOf } from "../core/knowledge";
import { tokenize, rankEntries } from "../core/retrieval/ranking";
import { memoryOS } from "../core/memory";
import type { MemoryEntry } from "../core/memory/types";

const SECRET = "memory test secret 99";

beforeEach(async () => {
  await vault.wipe();
  await vault.create(SECRET);
  await memoryStore.clearAll();
  await memoryStore.saveSettings({ enabled: true, retentionDays: null, maxEntries: 2000, autoApproveSources: false });
});

describe("memory creation + inspection", () => {
  it("ingests approved document memory and pending conversation memory", async () => {
    
    const doc = await ingest({
      kind: "document",
      content: "The VYOM sandbox confines file access to a single root directory.",
      source: { kind: "document", ref: "docs/sandbox.md", title: "Sandbox" },
      tags: ["security"],
    });
    expect(doc.approved).toBe(false); // default: sources require approval

    const approved = await ingest({
      kind: "note",
      content: "standup at 10am with design team",
      source: { kind: "note", ref: "note:standup" },
    });
    await memoryStore.setApproved(approved.id, true);

    const conv = await ingest({
      kind: "conversation",
      content: "user said the deployment is on fridays",
      source: { kind: "conversation", ref: "conv:123" },
    });
    expect(conv.approved).toBe(false); // conversations NEVER auto-approve

    const list = await memoryStore.list();
    expect(list.length).toBe(3);
    expect((await memoryStore.get(doc.id))?.content).toContain("sandbox");
  });

  it("chunks long documents", () => {
    const chunks = chunkContent("a. b. ".repeat(500), 400);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.length > 0)).toBe(true);
  });
});

describe("encrypted storage", () => {
  it("stores encrypted content when the vault is unlocked", async () => {
    
    const entry = await ingest({
      kind: "fact",
      content: "alice birthday is july 4th 1990",
      source: { kind: "user", ref: "manual" },
    });
    await memoryStore.setApproved(entry.id, true);
    const raw = await (await import("../core/storage/idb")).IdbStore;
    void raw;
    // re-read through a fresh instance to prove persistence is encrypted at rest
    const rawStore = new (await import("../core/storage/idb")).IdbStore("vyom-memory", 1, ["data"]);
    const persisted = await rawStore.get<string>("data", `mem:${entry.id}`);
    expect(persisted).toBeTruthy();
    const parsed = JSON.parse(persisted as string) as MemoryEntry & { cipher?: unknown };
    expect(parsed.encrypted).toBe(true);
    expect(parsed.cipher).toBeTruthy();
    expect(parsed.content).toBeUndefined(); // plaintext content is never stored at rest
    expect((parsed as { summary?: string }).summary).toBeUndefined();
    // roundtrip decryption
    const decrypted = await memoryStore.get(entry.id);
    expect(decrypted?.content).toContain("alice birthday");
  });
});

describe("retrieval", () => {
  it("retrieves approved memory by relevance with confidence", async () => {
    
    const e1 = await ingest({
      kind: "fact",
      content: "the database password policy requires rotation every 90 days",
      source: { kind: "user", ref: "manual" },
      tags: ["policy"],
    });
    const e2 = await ingest({
      kind: "note",
      content: "lunch plans with sam at the taco place",
      source: { kind: "note", ref: "note:lunch" },
    });
    await memoryStore.setApproved(e1.id, true);
    await memoryStore.setApproved(e2.id, true);

    const result = await retrieve("database password rotation", { permitted: true });
    expect(result.permitted).toBe(true);
    expect(result.results.length).toBeGreaterThan(0);
    expect(result.results[0].entry.id).toBe(e1.id); // most relevant first
    expect(result.results[0].confidence).toBeGreaterThan(0);
    expect(result.results[0].matchedTerms.length).toBeGreaterThan(0);
  });

  it("returns an incorrect retrieval when memory is disabled", async () => {
    await memoryStore.saveSettings({ enabled: false, retentionDays: null, maxEntries: 2000, autoApproveSources: false });
    const result = await retrieve("anything", { permitted: true });
    expect(result.permitted).toBe(false);
    expect(result.reason).toContain("disabled");
    expect(result.results).toEqual([]);
  });

  it("denies retrieval without the memory permission", async () => {
    const result = await retrieve("anything", { permitted: false });
    expect(result.permitted).toBe(false);
    expect(result.reason).toContain("not granted");
  });

  it("never retrieves unapproved (pending) memory", async () => {
    
    await ingest({
      kind: "conversation",
      content: "secret project codename falcon",
      source: { kind: "conversation", ref: "conv:1" },
    });
    const result = await retrieve("codename falcon", { permitted: true });
    expect(result.results).toEqual([]);
  });

  it("returns empty results for a query with no overlap", async () => {
    
    const e = await ingest({
      kind: "fact",
      content: "the sky is blue and the grass is green",
      source: { kind: "user", ref: "manual" },
    });
    await memoryStore.setApproved(e.id, true);
    const result = await retrieve("quantum superconductor research", { permitted: true });
    expect(result.results).toEqual([]);
  });
});

describe("memory deletion + retention + export", () => {
  it("deletes an entry explicitly", async () => {
    
    const e = await ingest({ kind: "fact", content: "temporary", source: { kind: "user", ref: "x" } });
    expect(await memoryStore.delete(e.id)).toBe(true);
    expect(await memoryStore.get(e.id)).toBeNull();
    expect(await memoryStore.delete(e.id)).toBe(false);
  });

  it("prunes entries beyond the retention policy", async () => {
    
    const old = await ingest({ kind: "note", content: "old note", source: { kind: "note", ref: "n1" } });
    await memoryStore.saveSettings({ enabled: true, retentionDays: 1, maxEntries: 2000, autoApproveSources: false });
    const pruned = await memoryStore.applyRetention(old.createdAt + 3 * 86_400_000);
    expect(pruned).toBeGreaterThan(0);
    expect(await memoryStore.get(old.id)).toBeNull();
  });

  it("exports all memory with metadata", async () => {
    
    await ingest({ kind: "note", content: "exported note", source: { kind: "note", ref: "n-export" } });
    const raw = await memoryStore.export();
    const parsed = JSON.parse(raw) as { entries: MemoryEntry[] };
    expect(parsed.entries.length).toBe(1);
    expect(parsed.entries[0].source.ref).toBe("n-export");
  });
});

describe("knowledge source tracking", () => {
  it("registers sources and tracks provenance", async () => {
    const source = registerKnowledgeSource({ kind: "research", name: "Threat brief", ref: "research/brief-12" });
    const entry = await ingest({
      kind: "fact",
      content: "actor X uses lure documents",
      source: { kind: "research", ref: "research/brief-12" },
    });
    await memoryStore.setApproved(entry.id, true);
    recordProvenance(entry.id, source.id);
    expect(provenanceOf(entry.id)).toBe("research/brief-12");
    const pack = contextPack(await retrieve("lure documents", { permitted: true, kind: "fact" }), 1000);
    expect(pack.blocks.length).toBeGreaterThan(0);
    expect(pack.blocks[0].source).toBe("research/brief-12");
  });
});

describe("ranking primitives", () => {
  it("tokenizes and ranks by tf-idf", () => {
    expect(tokenize("The quick BROWN fox!")).toContain("quick");
    const entries = [
      { id: "1", kind: "fact", content: "apple banana", tags: [], source: { kind: "user", ref: "a" }, confidence: 1, approved: true, createdAt: 0, updatedAt: 0, metadata: {}, encrypted: false, summary: undefined } as MemoryEntry,
      { id: "2", kind: "note", content: "apple orange", tags: [], source: { kind: "user", ref: "b" }, confidence: 1, approved: true, createdAt: 0, updatedAt: 0, metadata: {}, encrypted: false, summary: undefined } as MemoryEntry,
    ];
    const hits = rankEntries("banana", entries);
    expect(hits[0].entry.id).toBe("1");
  });

  it("facade approve/edit roundtrip", async () => {
    
    const e = await memoryOS.ingest({ kind: "note", content: "hello world", source: { kind: "note", ref: "n" } });
    await memoryOS.approve(e.id, true);
    const edited = await memoryOS.edit(e.id, { tags: ["greeting"] });
    expect(edited?.tags).toEqual(["greeting"]);
    expect(edited?.approved).toBe(true);
  });
});
