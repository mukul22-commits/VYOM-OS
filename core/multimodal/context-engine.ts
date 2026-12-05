/* Multimodal context engine — merges voice, text, vision (OCR/document/screen),
   gestures, and spatial state into one redacted context for the AI layer.
   Sensitive data (emails, phone numbers, IPv4/IPv6, file paths) is redacted
   before the context is ever exposed; the redaction is applied at the
   boundary so no raw capture text escapes to the model. */

export type Modality = "voice" | "text" | "image" | "document" | "screen" | "gesture" | "spatial";

export interface MultimodalInput {
  transcript?: string;
  text?: string;
  documentText?: string;
  screenText?: string;
  gesture?: string;
  spatial?: string;
}

export interface MultimodalContext {
  builtAt: number;
  modalities: Modality[];
  transcript: string;
  text: string;
  documentText: string;
  screenText: string;
  gesture: string;
  spatial: string;
  redacted: boolean;
}

const EMAIL = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
const PHONE = /\+?[0-9][0-9 ()\-.]{6,}[0-9]/g;
const IPV4 = /(?:[0-9]{1,3}\.){3}[0-9]{1,3}/g;
const IPV6 = /[0-9a-f]{1,4}(:[0-9a-f]{1,4}){2,7}/gi;
const PATHS = /(?:[A-Za-z]:)?[\\/][\w.\-]+(?:[\\/][\w.\-]+)+/g;

/** Redact sensitive data from extracted visual/voice text. */
export function redact(text: string): string {
  return text
    .replace(EMAIL, "[redacted-email]")
    .replace(IPV6, "[redacted-ip]")
    .replace(IPV4, "[redacted-ip]")
    .replace(PHONE, "[redacted-phone]")
    .replace(PATHS, "[redacted-path]");
}

export function buildContext(input: MultimodalInput): MultimodalContext {
  const context: MultimodalContext = {
    builtAt: Date.now(),
    modalities: [],
    transcript: input.transcript ?? "",
    text: input.text ?? "",
    documentText: input.documentText ?? "",
    screenText: input.screenText ?? "",
    gesture: input.gesture ?? "",
    spatial: input.spatial ?? "",
    redacted: false,
  };
  if (context.transcript) context.modalities.push("voice");
  if (context.text) context.modalities.push("text");
  if (context.documentText) context.modalities.push("document");
  if (context.screenText) context.modalities.push("screen");
  if (context.gesture) context.modalities.push("gesture");
  if (context.spatial) context.modalities.push("spatial");

  context.transcript = redact(context.transcript);
  context.text = redact(context.text);
  context.documentText = redact(context.documentText);
  context.screenText = redact(context.screenText);
  context.redacted = true;
  return context;
}

/** Compact summary for the AI prompt — already redacted. */
export function contextSummary(context: MultimodalContext): string {
  const parts: string[] = [];
  if (context.transcript) parts.push(`voice: ${context.transcript}`);
  if (context.text) parts.push(`text: ${context.text}`);
  if (context.documentText) parts.push(`document: ${context.documentText}`);
  if (context.screenText) parts.push(`screen: ${context.screenText}`);
  if (context.gesture) parts.push(`gesture: ${context.gesture}`);
  if (context.spatial) parts.push(`spatial: ${context.spatial}`);
  return parts.length > 0 ? parts.join(" | ") : "(no multimodal context)";
}