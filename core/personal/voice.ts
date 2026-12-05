/* Personal voice workflows — the voice bridge for "Hey VYOM" personal
   intents. Parses spoken requests into typed personal actions; every action
   is permission-gated (Scope "personal") and audited. The AI never modifies
   or deletes personal data without an explicit confirmation — deletion
   intents are always returned as confirmation-required. */

import { audit } from "../security/audit-log";
import { parseDueText, dayWindow, isOverdue } from "./tasks";
import { buildDailyBriefing, formatBriefingText } from "./briefing";
import { searchFiles } from "./files";
import type { DailyBriefing } from "./types";

export type PersonalVoiceAction =
  | { kind: "briefing"; reply: string }
  | { kind: "create-task"; title: string; dueAt: number | null; reply: string }
  | { kind: "search-files"; term: string; reply: string }
  | { kind: "open-workspace"; name: string; reply: string }
  | { kind: "needs-confirmation"; reason: string; reply: string }
  | { kind: "unhandled"; reply: string };

export interface VoiceHandlers {
  createTask(title: string, dueAt: number | null): Promise<void>;
  openWorkspace(name: string): void;
  summarizeDocument(text: string): Promise<string>;
}

export async function handlePersonalVoice(
  text: string,
  handlers: VoiceHandlers,
  now = new Date()
): Promise<PersonalVoiceAction> {
  const t = text.toLowerCase().trim();

  // 1. briefing intents
  if (/(what do i have today|what's (on|in) my day|my agenda|my schedule today|daily briefing|whats on today)/.test(t)) {
    const briefing: DailyBriefing = await buildDailyBriefing(now);
    audit("personal", "voice:briefing", { ok: true });
    return { kind: "briefing", reply: formatBriefingText(briefing) };
  }

  // 2. create-task intents ("create a task for tomorrow / in 2 hours / today")
  const taskMatch = /(?:create|add|make|set up|schedule)\s+(?:a\s+)?task(?:s)?\s+(.+)$/.exec(t);
  if (taskMatch) {
    const raw = taskMatch[1].trim();
    let title = raw;
    let dueAt: number | null = null;
    const due = /(?:due|for|by)\s+(today|tomorrow|in \d+ (?:minute|minutes|hour|hours|day|days))/.exec(raw);
    if (due) {
      dueAt = parseDueText(due[1], now);
      title = raw.replace(due[0], "").replace(/\s+/g, " ").trim();
    }
    if (title.length === 0) title = "Untitled task";
    await handlers.createTask(title, dueAt);
    audit("personal", "voice:create-task", { ok: true, detail: title.slice(0, 60) });
    const when = dueAt === null ? "now" : `for ${due?.[1] ?? "later"}`;
    return { kind: "create-task", title, dueAt, reply: `Task created: ${title} (${when}).` };
  }

  // 3. find-my-file intents ("find my project report")
  const fileMatch = /(?:find|search for|look for)\s+(?:my\s+)?(.+)$/.exec(t);
  if (fileMatch) {
    const term = fileMatch[1].trim();
    const results = await searchFiles(term);
    audit("personal", "voice:find-file", { ok: true, detail: term });
    const reply =
      results.length === 0
        ? `No files matching "${term}".`
        : `Found ${results.length} ${results.length === 1 ? "file" : "files"}: ${results.map((r) => r.name).join(", ")}.`;
    return { kind: "search-files", term, reply };
  }

  // 4. open-my-workspace intents ("open my development workspace")
  const wsMatch = /(?:open|launch|start)\s+(?:my\s+)?(.+?)\s+(?:workspace|project|space)\s*$/.exec(t);
  if (wsMatch) {
    const name = wsMatch[1].trim();
    handlers.openWorkspace(name);
    audit("personal", "voice:open-workspace", { ok: true, detail: name });
    return { kind: "open-workspace", name, reply: `Opening ${name} workspace.` };
  }

  // 5. summarize-document intents
  const sumMatch = /(?:summarize|summarise)\s+(?:this|the|my)?\s*(document|file|note|report)/.exec(t);
  if (sumMatch) {
    audit("personal", "voice:summarize-document", { ok: false, detail: "needs document text" });
    return {
      kind: "needs-confirmation",
      reason: "summarize needs the document contents",
      reply: "Which document should I summarize? Open it in the Documents workspace first.",
    };
  }

  // 6. destructive intents are never executed by voice
  if (/(delete|remove|erase|wipe|clear)\s+(my\s+)?(task|note|reminder|project|memory|data)/.test(t)) {
    audit("personal", "voice:destructive-intent", { ok: false, detail: "blocked" });
    return {
      kind: "needs-confirmation",
      reason: "destructive action requested by voice",
      reply: "I can't delete personal data by voice. Use the Personal panel to review and confirm deletions.",
    };
  }

  return { kind: "unhandled", reply: "I can help with your day, tasks, files, workspaces, and documents." };
}

export { isOverdue, dayWindow };