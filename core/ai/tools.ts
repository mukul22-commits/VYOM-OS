/* Tool/agent runtime — parses proposed ACTION lines out of model output and
   validates them against the permission matrix. The model can only *propose*
   an action; nothing is executed until the caller runs it through the OS
   permission/tool layer (command engine + confirmation gate). */

import {
  AI_REQUESTABLE,
  type CommandType,
} from "../security/permissions";
import { validateAIRequest, type ParsedCommand, type CommandVerdict } from "./command-engine";

/** Types a model may ever propose. Anything else is dropped + logged. */
const PROPOSABLE: CommandType[] = AI_REQUESTABLE;

const ACTION_LINE = /\bACTION:\s*(\{.*\})\s*$/gm;

export interface ProposedAction {
  line: string;
  raw: string;
  parsed: ParsedCommand | null;
  verdict: CommandVerdict;
  index: number;
}

function safeParseActionJson(raw: string): Record<string, unknown> | null {
  try {
    const obj = JSON.parse(raw, (key, value) => {
      if (key === "__proto__" || key === "constructor" || key === "prototype") {
        return undefined;
      }
      return value;
    }) as unknown;
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
    return obj as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Extract every ACTION line from a chunk of model output (stream-safe: each
 *  invocation scans the accumulated text). Returns the actions found. */
export function extractActions(text: string): ProposedAction[] {
  const out: ProposedAction[] = [];
  let m: RegExpExecArray | null;
  ACTION_LINE.lastIndex = 0;
  while ((m = ACTION_LINE.exec(text)) !== null) {
    const line = m[0];
    const raw = m[1];
    let parsed: ParsedCommand | null = null;
    const obj = safeParseActionJson(raw);
    if (obj && typeof obj.type === "string") {
      const cmdType = obj.type as CommandType;
      const safeModule =
        typeof obj.module === "string" && /^[a-z0-9_-]{1,40}$/i.test(obj.module)
          ? obj.module
          : undefined;
      const safePayload =
        typeof obj.args === "object" && obj.args !== null && !Array.isArray(obj.args)
          ? ({ ...(obj.args as Record<string, unknown>) })
          : undefined;
      parsed = { type: cmdType, module: safeModule, payload: safePayload };
    }
    const verdict = parsed
      ? validateAIRequest(parsed)
      : { allowed: false, reason: "malformed ACTION payload" };
    if (verdict.allowed && parsed && !PROPOSABLE.includes(parsed.type)) {
      verdict.allowed = false;
      verdict.reason = `model may not propose '${parsed.type}'`;
    }
    out.push({ line, raw, parsed, verdict, index: m.index });
  }
  return out;
}

/** True when a model output block contains any *executable* proposed action. */
export function hasExecutableAction(text: string): boolean {
  return extractActions(text).some((a) => a.verdict.allowed);
}