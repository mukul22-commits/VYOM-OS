/* Conversation context — bounded, expiring, in-memory per conversation.
   Server-side only. Rolling window of message pairs; old turns are trimmed so
   memory cannot grow without bound. */

import type { AIMessage } from "./types";

const MAX_TURNS = 12; // message pairs kept
const MAX_CONTEXT_LEN = 12_000; // characters across the window
const TTL_MS = 30 * 60_000;

interface Conversation {
  messages: AIMessage[];
  updatedAt: number;
}

const conversations = new Map<string, Conversation>();

function sweep(): void {
  const now = Date.now();
  for (const [key, conv] of conversations) {
    if (now - conv.updatedAt > TTL_MS) conversations.delete(key);
  }
}

/** Append a user turn + assistant turn. Returns the trimmed history (system
 *  prompt excluded; caller prepends it). */
export function appendTurn(
  conversationId: string,
  userText: string,
  assistantText: string
): AIMessage[] {
  sweep();
  const conv = conversations.get(conversationId) ?? { messages: [], updatedAt: 0 };
  conv.messages.push({ role: "user", content: userText });
  if (assistantText) conv.messages.push({ role: "assistant", content: assistantText });
  // trim oldest pairs
  while (conv.messages.length > MAX_TURNS * 2) {
    conv.messages.splice(0, 2);
  }
  // trim by characters (keep the most recent)
  let total = 0;
  const kept: AIMessage[] = [];
  for (let i = conv.messages.length - 1; i >= 0; i--) {
    const len = conv.messages[i].content.length;
    if (total + len > MAX_CONTEXT_LEN) break;
    total += len;
    kept.unshift(conv.messages[i]);
  }
  conv.messages = kept;
  conv.updatedAt = Date.now();
  conversations.set(conversationId, conv);
  return [...conv.messages];
}

/** Read history for a conversation (most recent turn last). */
export function getHistory(conversationId: string): AIMessage[] {
  sweep();
  return [...(conversations.get(conversationId)?.messages ?? [])];
}

export function clearConversation(conversationId: string): void {
  conversations.delete(conversationId);
}

export function conversationCount(): number {
  sweep();
  return conversations.size;
}

/** Exposed for tests + system telemetry. */
export function conversationSizes(): Map<string, number> {
  sweep();
  return new Map([...conversations].map(([k, v]) => [k, v.messages.length]));
}