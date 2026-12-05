/* AI-assisted document operations — summarize / extract / keywords over text
   the user explicitly supplies. PRIVACY: local-first by default. Cloud AI is
   attempted ONLY when an operator has explicitly granted cloud-processing
   consent for the "personal.document-operations" purpose (core/ai/privacy.ts);
   otherwise the deterministic local extractive fallback runs and nothing ever
   leaves the device. When cloud IS used, the egress is audited as a warning
   and the result is labeled dataEgress="cloud-provider". Files are never
   modified by these operations. */

import { runAI, type RunAIOptions } from "../ai/core";
import { assertCloudProcessingAllowed, CloudProcessingDeniedError } from "../ai/privacy";
import { audit } from "../security/audit-log";
import type { DocumentOperationResult } from "./types";

export const DOCUMENT_OPS_CLOUD_PURPOSE = "personal.document-operations";

export type DocumentOp = "summarize" | "extract" | "keywords";

function localSummary(text: string, maxSentences = 3): string {
  const clean = text.replace(/\s+/g, " ").trim();
  const sentences = clean.split(/(?<=[.!?])\s+/);
  if (sentences.length <= maxSentences) return clean;
  return sentences.slice(0, maxSentences).join(" ") + " …";
}

function localKeywords(text: string, max = 6): string[] {
  const stop = new Set(["the", "a", "an", "and", "or", "but", "of", "to", "in", "for", "on", "with", "is", "are", "this", "that", "it", "as", "at", "by", "from"]);
  const counts = new Map<string, number>();
  for (const word of text.toLowerCase().match(/[a-z0-9]{3,}/g) ?? []) {
    if (stop.has(word)) continue;
    counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, max)
    .map(([w]) => w);
}

function localExtract(text: string): string {
  return localKeywords(text, 12).join(", ");
}

async function viaAI(
  op: DocumentOp,
  title: string,
  text: string,
  auditKey: string,
  providerFactory?: RunAIOptions["providerFactory"]
): Promise<string | null> {
  // PRIVACY GATE — fails closed. Without explicit consent this throws before
  // any provider access, so user documents can never silently reach the cloud.
  try {
    assertCloudProcessingAllowed(DOCUMENT_OPS_CLOUD_PURPOSE);
  } catch (e) {
    if (e instanceof CloudProcessingDeniedError) return null; // local fallback
    throw e;
  }
  const prompt =
    op === "summarize"
      ? `Summarize the following document in 3-5 concise sentences.\n\n${text.slice(0, 6000)}`
      : op === "keywords"
        ? `List the most relevant keywords for this document as a comma-separated list.\n\n${text.slice(0, 6000)}`
        : `Extract the key facts, names, dates, and numbers from this document as a bullet list.\n\n${text.slice(0, 6000)}`;
  try {
    const stream = await runAI(
      { prompt, module: "personal", sandboxedContext: [{ source: "user document", untrusted: true, text: text.slice(0, 4000) }] },
      {
        auditKey,
        audit: (source, action, opts) => audit(source, action, opts),
        // test seam: injectable provider factory (never bypasses the gate)
        providerFactory,
      }
    );
    let out = "";
    const reader = stream.stream.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      out += new TextDecoder().decode(value);
    }
    if (out.trim().length === 0) return null;
    return out.trim();
  } catch {
    // Provider/stream failures degrade to the local fallback — by design.
    return null;
  }
}

/** Run an AI-assisted document operation. Never edits the document.
    Local-first: cloud is used only with explicit consent (see privacy.ts). */
export async function runDocumentOperation(
  input: { op: DocumentOp; title: string; content: string; sourceRef?: string },
  auditKey = "personal",
  opts: { providerFactory?: RunAIOptions["providerFactory"] } = {}
): Promise<DocumentOperationResult> {
  if (!input.content || input.content.length === 0) throw new Error("document content is empty");
  const ai = await viaAI(input.op, input.title, input.content, auditKey, opts.providerFactory);
  const output =
    ai ??
    (input.op === "summarize"
      ? localSummary(input.content)
      : input.op === "keywords"
        ? localKeywords(input.content).join(", ")
        : localExtract(input.content));
  const dataEgress = ai !== null ? "cloud-provider" : "none";
  audit("personal", `document:${input.op}`, { ok: true, detail: `${input.title.slice(0, 60)} viaAI=${ai !== null} egress=${dataEgress}` });
  return { op: input.op, title: input.title, output, sourceRef: input.sourceRef, viaAI: ai !== null, dataEgress };
}