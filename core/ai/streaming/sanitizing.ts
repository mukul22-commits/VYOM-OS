/* Sanitizing stream pipe — forwards provider text deltas through the full
   output-validation chain: control-char stripping → credential redaction →
   hard length cap. On settle (drain, error, or abort) it reports the full
   text, redactions, and truncation for audit/metrics. */

import { sanitizeOutput, type Redaction } from "../sanitize";
import { stripControlChars, MAX_OUTPUT_CHARS } from "../security/validate";

export interface SanitizePipeResult {
  fullText: string;
  redactions: Redaction[];
  truncated: boolean;
}

export interface SanitizePipeOptions {
  signal: AbortSignal;
  /** Called exactly once when the pipe settles (drain / error / cancel). */
  onSettled(result: SanitizePipeResult, aborted: boolean): void;
}

/**
 * Wrap an upstream provider stream with sanitization. Aborting `opts.signal`
 * cancels the upstream read, so cancellation unblocks immediately.
 */
export function sanitizingStream(
  upstream: ReadableStream<Uint8Array>,
  opts: SanitizePipeOptions
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const redactions: Redaction[] = [];
  let fullText = "";
  let truncated = false;
  let aborted = false;

  return new ReadableStream<Uint8Array>({
    async start(streamCtrl) {
      const reader = upstream.getReader();
      const onAbort = () => {
        aborted = true;
        void reader.cancel().catch(() => undefined); // unblocks a pending read
      };
      opts.signal.addEventListener("abort", onAbort);
      try {
        while (true) {
          if (aborted || opts.signal.aborted) break;
          const { done, value } = await reader.read();
          if (done) break;
          const chunk = decoder.decode(value, { stream: true });
          fullText += chunk;
          if (fullText.length > MAX_OUTPUT_CHARS) {
            truncated = true;
            break;
          }
          const safe = sanitizeOutput(stripControlChars(chunk), redactions);
          if (safe) streamCtrl.enqueue(encoder.encode(safe));
        }
        streamCtrl.close();
      } catch {
        aborted = true;
        streamCtrl.error(new Error("stream_interrupted"));
      } finally {
        opts.signal.removeEventListener("abort", onAbort);
        reader.releaseLock();
        opts.onSettled({ fullText, redactions, truncated }, aborted);
      }
    },
    cancel() {
      aborted = true;
    },
  });
}