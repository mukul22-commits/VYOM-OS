/* Multimodal intent parser — maps operator utterances to vision/multimodal
   actions. Deterministic keyword matching; an intent declares which
   modalities it requires and whether the current context satisfies them.
   Examples: "read this document", "explain this error on screen",
   "identify the important information here", "open the relevant investigation". */

import type { Modality } from "./context-engine";
import { contextSummary, type MultimodalContext } from "./context-engine";

export type IntentAction =
  | "document-read"
  | "screen-explain"
  | "extract-key-info"
  | "open-investigation"
  | "unknown";

export interface IntentSpec {
  action: IntentAction;
  label: string;
  requires: Modality[];
}

const INTENTS: IntentSpec[] = [
  { action: "document-read", label: "Read this document", requires: ["document"] },
  { action: "screen-explain", label: "Explain this error on screen", requires: ["screen"] },
  { action: "extract-key-info", label: "Identify the important information here", requires: ["document", "screen"] },
  { action: "open-investigation", label: "Open the relevant investigation", requires: ["screen"] },
];

export function parseIntent(utterance: string): IntentSpec {
  const u = utterance.toLowerCase();
  if (/read this document|read the document|read document/i.test(u)) return INTENTS[0];
  if (/explain (this|the) (error|screen)|what('s| is) wrong on (the )?screen/i.test(u)) return INTENTS[1];
  if (/identify|important information|key (info|information)|what('s| is) important/i.test(u)) return INTENTS[2];
  if (/open (the )?(relevant )?investigation|open (the )?case|investigate (this|the)/i.test(u)) return INTENTS[3];
  return { action: "unknown", label: "Unknown intent", requires: [] };
}

export interface IntentResolution {
  intent: IntentSpec;
  satisfied: boolean;
  missing: Modality[];
  plan: string;
}

/** Check an intent against the current multimodal context. */
export function resolveIntent(utterance: string, context: MultimodalContext): IntentResolution {
  const intent = parseIntent(utterance);
  const present = new Set(context.modalities);
  const missing = intent.requires.filter((m) => !present.has(m));
  const satisfied = missing.length === 0;
  return {
    intent,
    satisfied,
    missing,
    plan: satisfied
      ? `${intent.label} — executable with current context: ${contextSummary(context)}`
      : `${intent.label} — cannot execute, missing modality: ${missing.join(", ")}`,
  };
}