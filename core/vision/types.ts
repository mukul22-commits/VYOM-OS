/* Vision & multimodal types. Vision is a provider abstraction: the default
   production state has NO provider attached ("not-available"). A fixture
   provider exists for tests/lab use and is explicitly labeled LAB — it is
   never attached by default and never presented as live vision. */

export type VisionErrorKind =
  | "not-available"
  | "permission-denied"
  | "camera-unavailable"
  | "screen-unavailable"
  | "processing-failed";

export class VisionError extends Error {
  constructor(
    public readonly kind: VisionErrorKind,
    message: string
  ) {
    super(message);
    this.name = "VisionError";
  }
}

export type VisionModality = "ocr" | "document" | "objects" | "screen";

export interface VisionAnalysisInput {
  modality: VisionModality;
  /** Opaque data handed to the provider (image buffer, canvas, file, text). */
  data: unknown;
}

export interface VisionAnalysisOutput {
  text: string;
  labels: string[];
  confidence: number; // 0..1
  /** Explicit labeling: real providers output "live", fixtures output "lab". */
  provenance: "live" | "lab";
}

export interface VisionProvider {
  id: string;
  name: string;
  /** Which modalities this provider can serve. */
  capabilities: VisionModality[];
  analyze(input: VisionAnalysisInput): Promise<VisionAnalysisOutput>;
}

export type VisionProviderStatus = "not-available" | "fixture" | "real";

export const VISION_MODALITY_LABELS: Record<VisionModality, string> = {
  ocr: "OCR",
  document: "Document understanding",
  objects: "Object recognition",
  screen: "Screen context",
};