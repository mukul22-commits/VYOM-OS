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
    try {
      const obj = JSON.parse(raw) as Record<string, unknown>;
      if (typeof obj.type === "string") {
        parsed = { type: obj.type as CommandType, module: typeof obj.module === "string" ? obj.module : undefined, payload: typeof obj.args === "object" && obj.args !== null ? (obj.args as Record<string, unknown>) : undefined };
      }
    } catch {
      parsed = null;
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