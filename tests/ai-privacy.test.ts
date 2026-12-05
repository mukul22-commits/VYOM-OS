/* P1 remediation — AI data-privacy regression tests.
   The gate must fail closed: with NO consent, user documents never reach a
   cloud provider even when API keys are ambient in the environment. With
   explicit consent, egress happens, is labeled, and is audited. */

import { describe, expect, it, afterEach } from "vitest";
import { runDocumentOperation, DOCUMENT_OPS_CLOUD_PURPOSE } from "../core/personal/document";
import {
  assertCloudProcessingAllowed,
  CloudProcessingDeniedError,
  getCloudProcessingPolicy,
  grantCloudConsent,
  resetCloudProcessingPolicyForTests,
  revokeCloudConsent,
} from "../core/ai/privacy";
import type { AIProvider } from "../core/ai/providers/types";

afterEach(() => {
  resetCloudProcessingPolicyForTests();
});

function stubEnv(patch: Record<string, string | undefined>): void {
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

/** A provider factory that FAILS the test if the provider is ever touched. */
function forbiddenProvider(): AIProvider {
  throw new Error("PRIVACY VIOLATION: cloud provider was invoked without consent");
}

describe("cloud-processing privacy gate", () => {
  it("denies by default and reports the policy", () => {
    const p = getCloudProcessingPolicy();
    expect(p.allowed).toBe(false);
    expect(() => assertCloudProcessingAllowed(DOCUMENT_OPS_CLOUD_PURPOSE)).toThrow(CloudProcessingDeniedError);
  });

  it("consent is purpose-scoped — a different purpose is still denied", () => {
    grantCloudConsent("operator:test", "some.other.purpose");
    expect(() => assertCloudProcessingAllowed(DOCUMENT_OPS_CLOUD_PURPOSE)).toThrow(CloudProcessingDeniedError);
    expect(() => assertCloudProcessingAllowed("some.other.purpose")).not.toThrow();
  });

  it("REGRESSION: ambient API keys cannot cause cloud transmission of user documents", async () => {
    // Simulate the exact audit-finding environment: keys present, no consent.
    process.env.GEMINI_API_KEY = "ambient-key-that-must-not-trigger-egress";
    try {
      const result = await runDocumentOperation(
        { op: "keywords", title: "t", content: "security sandbox security audit sandbox" },
        "test",
        { providerFactory: forbiddenProvider } // fails the test if the provider is touched
      );
      expect(result.viaAI).toBe(false);
      expect(result.dataEgress).toBe("none");
      expect(result.output).toContain("security"); // deterministic local extraction
    } finally {
      delete process.env.GEMINI_API_KEY;
    }
  });

  it("with explicit consent, the provider IS used and egress is labeled", async () => {
    grantCloudConsent("operator:test", DOCUMENT_OPS_CLOUD_PURPOSE);
    // provider chain must consider itself configured (factory is injected regardless)
    stubEnv({ AI_PROVIDER: "gemini", GEMINI_API_KEY: "k", OPENAI_API_KEY: "k", AI_MAX_RETRIES: "0" });
    let called = false;
    const stubProvider: AIProvider = {
      id: "stub",
      async complete() {
        called = true;
        const encoder = new TextEncoder();
        return new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(encoder.encode("security, sandbox, audit"));
            c.close();
          },
        });
      },
    };
    try {
      const result = await runDocumentOperation(
        { op: "keywords", title: "t", content: "security sandbox security audit sandbox" },
        "test",
        { providerFactory: () => stubProvider }
      );
      expect(called).toBe(true);
      expect(result.viaAI).toBe(true);
      expect(result.dataEgress).toBe("cloud-provider");
    } finally {
      stubEnv({ AI_PROVIDER: undefined, GEMINI_API_KEY: undefined, OPENAI_API_KEY: undefined, AI_MAX_RETRIES: undefined });
    }
  });

  it("revoking consent returns the system to local-only", async () => {
    grantCloudConsent("operator:test", DOCUMENT_OPS_CLOUD_PURPOSE);
    revokeCloudConsent("operator:test");
    const result = await runDocumentOperation(
      { op: "summarize", title: "Memo", content: "One. Two. Three. Four." },
      "test",
      { providerFactory: forbiddenProvider }
    );
    expect(result.viaAI).toBe(false);
    expect(result.dataEgress).toBe("none");
  });
});