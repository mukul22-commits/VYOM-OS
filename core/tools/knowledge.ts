/* Knowledge tool — asks the assistant through the AI proxy. Read-only with
   strict bounds: the prompt is capped, and the result counts toward the agent's
   token budget. When the proxy is unavailable it fails gracefully. */

import type { Tool, ToolContext, ToolResult } from "./types";

const MAX_PROMPT = 2000;
const MAX_REPLY = 8000;

export const knowledgeAskTool: Tool = {
  id: "knowledge.ask",
  name: "Ask Assistant",
  description: "Ask the VYOM assistant a question; returns a concise text answer.",
  keywords: ["ask", "question", "explain", "what", "why", "how", "research", "summarize", "knowledge"],
  risk: "low",
  requiresScope: "ai",
  execute: async (input, ctx): Promise<ToolResult> => {
    const { prompt } = (input ?? {}) as { prompt?: string };
    if (!prompt) return { ok: false, error: "input.prompt is required" };
    if (prompt.length > MAX_PROMPT) {
      return { ok: false, error: `prompt too large (max ${MAX_PROMPT} chars)` };
    }
    if (ctx.signal.aborted) return { ok: false, error: "cancelled" };
    try {
      const res = await fetch("/api/ai/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt,
          module: "ai",
          sandboxedContext: [{ source: "agent", untrusted: true, text: prompt.slice(0, 500) }],
        }),
        signal: ctx.signal,
      });
      if (!res.ok || !res.body) {
        return { ok: false, error: `assistant unavailable (${res.status})` };
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let text = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
        if (text.length > MAX_REPLY) break;
      }
      reader.releaseLock();
      if (!text.trim()) return { ok: false, error: "assistant returned nothing" };
      ctx.audit("knowledge.ask", { ok: true, detail: `${text.length} chars` });
      return { ok: true, data: { answer: text.slice(0, MAX_REPLY) }, tokens: Math.max(1, Math.round(text.length / 4)) };
    } catch (err) {
      if (ctx.signal.aborted) return { ok: false, error: "cancelled" };
      return { ok: false, error: String(err) };
    }
  },
};