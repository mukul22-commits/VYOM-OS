/* Vision provider registry. Production default: NO provider — clean
   "not-available" errors until a provider is explicitly attached. A fixture
   provider is exported for tests/lab only and is labeled as such; attaching it
   in production is an explicit operator decision, audited. */

import { audit } from "../security/audit-log";
import { VisionError, type VisionProvider, type VisionProviderStatus, type VisionAnalysisOutput, type VisionModality } from "./types";

let provider: VisionProvider | null = null;
let attachedBy = "";

export function attachVisionProvider(p: VisionProvider | null, caller: string): void {
  provider = p;
  attachedBy = caller;
  audit("vision", "provider:attach", {
    ok: true,
    detail: `${p ? `${p.id} (${p.name})` : "none"} by ${caller}`,
  });
}

export function visionProvider(): VisionProvider | null {
  return provider;
}

export function visionProviderStatus(): { status: VisionProviderStatus; provider: string; attachedBy: string } {
  if (!provider) return { status: "not-available", provider: "", attachedBy };
  if (provider.id === "fixture") return { status: "fixture", provider: provider.name, attachedBy };
  return { status: "real", provider: provider.name, attachedBy };
}

/** Run a vision analysis through the attached provider, with explicit errors. */
export async function runVisionAnalysis(
  modality: VisionModality,
  data: unknown,
  caller: string
): Promise<VisionAnalysisOutput> {
  if (!provider) throw new VisionError("not-available", "no vision provider attached");
  if (!provider.capabilities.includes(modality)) {
    throw new VisionError("not-available", `provider '${provider.id}' cannot serve modality '${modality}'`);
  }
  try {
    const output = await provider.analyze({ modality, data });
    audit("vision", `analysis:${modality}`, { ok: true, detail: `${caller} provenance=${output.provenance}` });
    return output;
  } catch (err) {
    audit("vision", `analysis:${modality}`, { ok: false, detail: `${caller} ${String(err)}` });
    throw new VisionError("processing-failed", String(err));
  }
}

/**
 * Fixture provider — LAB ONLY. Deterministic canned outputs used by tests and
 * the lab panel. Never attached by default; its outputs carry provenance "lab".
 */
export const fixtureVisionProvider: VisionProvider = {
  id: "fixture",
  name: "Fixture vision (LAB)",
  capabilities: ["ocr", "document", "objects", "screen"],
  async analyze(input): Promise<VisionAnalysisOutput> {
    const text = String(input.data ?? "");
    switch (input.modality) {
      case "ocr":
        return { text: `[LAB OCR] ${text.trim()}`, labels: ["text"], confidence: 0.92, provenance: "lab" };
      case "document":
        return { text: `[LAB DOC] ${text.trim()}`, labels: ["page"], confidence: 0.88, provenance: "lab" };
      case "objects":
        return { text: `[LAB OBJ] ${text.trim()}`, labels: ["object"], confidence: 0.76, provenance: "lab" };
      case "screen":
        return { text: `[LAB SCREEN] ${text.trim()}`, labels: ["screen"], confidence: 0.8, provenance: "lab" };
    }
  },
};