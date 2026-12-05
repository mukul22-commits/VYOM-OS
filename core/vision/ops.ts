/* High-level vision operations — OCR, document understanding, object
   recognition, screen context. Each op routes through the attached provider
   with explicit not-available / permission / processing failures. All
   extracted text is redacted before it can reach the multimodal context. */

import { runVisionAnalysis } from "./providers";
import { VisionError } from "./types";
import { redact } from "../multimodal/context-engine";

export async function recognizeText(data: unknown, caller: string): Promise<string> {
  const output = await runVisionAnalysis("ocr", data, caller);
  return redact(output.text);
}

export async function understandDocument(data: unknown, caller: string): Promise<string> {
  const output = await runVisionAnalysis("document", data, caller);
  return redact(output.text);
}

export async function recognizeObjects(data: unknown, caller: string): Promise<string[]> {
  const output = await runVisionAnalysis("objects", data, caller);
  return output.labels.map((l) => redact(l));
}

export async function explainScreen(data: unknown, caller: string): Promise<string> {
  const output = await runVisionAnalysis("screen", data, caller);
  return redact(output.text);
}

export async function visionOpOrFail(kind: "not-available", message: string): Promise<never> {
  throw new VisionError(kind, message);
}