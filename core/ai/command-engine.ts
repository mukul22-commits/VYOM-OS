/* Command engine — Sections 2.10 & 3.3.
   Parses voice/gesture intent into typed, allowlisted commands. Validation
   happens BEFORE any AI call; the AI can only request commands in
   AI_REQUESTABLE. Destructive/vault/network actions need a second gesture. */

import {
  AI_REQUESTABLE,
  commandSeverity,
  gestureCommand,
  isWhitelistedGesture,
  permissionMatrix,
  type CommandSeverity,
  type CommandType,
  type GestureName,
} from "../security/permissions";

export interface ParsedCommand {
  type: CommandType;
  module?: string;
  payload?: Record<string, unknown>;
}

export interface CommandVerdict {
  allowed: boolean;
  command?: ParsedCommand;
  reason?: string;
  severity?: CommandSeverity;
}

/** Map a recognized gesture to a typed command. Unknown gestures log, never act. */
export function gestureToCommand(name: GestureName): CommandVerdict {
  if (!isWhitelistedGesture(name)) {
    return { allowed: false, reason: `gesture not whitelisted: ${name}` };
  }
  const type = gestureCommand(name);
  if (!type) {
    return { allowed: false, reason: `gesture maps to no command: ${name}` };
  }
  return {
    allowed: true,
    command: { type },
    severity: commandSeverity(type),
  };
}

/** Parse a voice transcript into a typed command. Phase 2 wires this to Gemini. */
export function parseVoiceCommand(text: string): ParsedCommand | null {
  const t = text.toLowerCase().trim();
  const words = t.split(/\s+/);

  const moduleMatch = permissionMatrix.moduleScopes.find(
    (m) => t.includes(m.module) || words.includes(m.module)
  );

  // "open app" / "open vyom" / "show home" → the shell launcher, not a module.
  if (/^(open|launch|show|go\s*to)\s+(the\s+)?(app\b|vyom\b|home\b|os\b|launcher\b|menu\b)/.test(t)) {
    return { type: "launcher" };
  }
  if (/^(open|launch|show|go to)\b/.test(t)) {
    return { type: "open", module: moduleMatch?.module };
  }
  if (/^(rotate|spin|turn)\b/.test(t)) {
    return { type: "rotate", payload: { direction: /left/.test(t) ? "left" : "right" } };
  }
  if (/^(expand|open up|focus)\b/.test(t)) {
    return { type: "expand", module: moduleMatch?.module };
  }
  if (/^(collapse|close|minimize)\b/.test(t)) {
    return { type: "collapse", module: moduleMatch?.module };
  }
  if (/^search\b/.test(t)) {
    return { type: "search", payload: { term: t.replace(/^search/, "").trim() } };
  }
  if (/^(forget everything|clear context|lock session)$/.test(t)) {
    return { type: "lock" };
  }
  if (/^(settings|preferences)$/.test(t)) {
    return { type: "settings" };
  }
  if (/^(launcher|apps|applications)$/.test(t)) {
    return { type: "launcher" };
  }
  if (/^(workspace|layout)$/.test(t)) {
    return { type: "workspace-load" };
  }
  if (/^save workspace/.test(t)) {
    return { type: "workspace-save" };
  }
  if (/^explain\b/.test(t)) {
    return { type: "explain", module: moduleMatch?.module };
  }
  if (moduleMatch) {
    return { type: "query", module: moduleMatch.module };
  }
  if (t.length === 0 || words.every((w) => /^(vyom|vyomos|ok|hey|a)/.test(w))) {
    return null;
  }
  return { type: "query" };
}

/** AI-requested commands must pass the permission matrix + confirmation gate. */
export function validateAIRequest(request: ParsedCommand): CommandVerdict {
  if (!AI_REQUESTABLE.includes(request.type)) {
    return {
      allowed: false,
      reason: `AI may not request command '${request.type}'`,
    };
  }
  return { allowed: true, command: request, severity: commandSeverity(request.type) };
}

/** High-severity commands require a second confirmation gesture. */
export function needsConfirmation(type: CommandType): boolean {
  return commandSeverity(type) === "confirm" || commandSeverity(type) === "reauthenticate";
}
