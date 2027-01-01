/** Read-only projection of existing stores. This module never executes tools,
 * grants permission, invents progress, or becomes a second execution store. */
export type AssistantPhase =
  | "idle" | "listening" | "processing" | "running"
  | "awaiting-approval" | "speaking" | "cancelled" | "error";

export interface ActivitySession {
  taskId: string;
  status: string;
  startedAt: number;
}

export interface ActivityApproval {
  id: string;
  taskId: string;
  expiresAt: number;
}

export interface ActivityResult {
  taskId: string;
  status: string;
  endedAt: number;
}

export interface ActivityInput {
  voiceStatus: string;
  voiceError: string | null;
  voicePending: boolean;
  chatStreaming: boolean;
  chatError: string | null;
  chatPendingCount: number;
  playback: "idle" | "preparing" | "speaking";
  sessions: Readonly<Record<string, ActivitySession>>;
  approvals: readonly ActivityApproval[];
  history: readonly ActivityResult[];
  now: number;
}

const ACTIVE = new Set([
  "queued", "planning", "running", "awaiting-plan-approval", "awaiting-step-approval",
]);
const AWAITING = new Set(["awaiting-plan-approval", "awaiting-step-approval"]);
const FAILED = new Set(["failed", "timed-out", "denied"]);
const TERMINAL_NOTICE_MS = 8000;

export const PHASE_LABELS: Record<AssistantPhase, string> = {
  idle: "Ready",
  listening: "Listening",
  processing: "Processing",
  running: "Tasks running",
  "awaiting-approval": "Review needed",
  speaking: "Speaking",
  cancelled: "Cancelled",
  error: "Attention needed",
};

export function isActiveTask(status: string): boolean {
  return ACTIVE.has(status);
}

/** A stale, orphaned, expired, or terminal-task approval is not actionable.
 * This is only a UI preflight; the executor remains the authorization boundary. */
export function isCurrentApproval(
  approval: ActivityApproval,
  sessions: Readonly<Record<string, ActivitySession>>,
  now: number,
): boolean {
  const session = sessions[approval.taskId];
  return Number.isFinite(now) && Number.isFinite(approval.expiresAt)
    && approval.expiresAt > now && !!session
    && session.taskId === approval.taskId && AWAITING.has(session.status);
}

/** Permission prompts win, but old errors never hide active work. Microphone
 * and playback badges must also be displayed independently: activity can overlap. */
export function deriveAssistantActivity(input: ActivityInput): {
  phase: AssistantPhase;
  activeTasks: number;
  reviewCount: number;
} {
  const sessions = Object.values(input.sessions);
  const activeTasks = sessions.filter((s) => isActiveTask(s.status)).length;
  const reviewCount = input.approvals.filter((a) =>
    isCurrentApproval(a, input.sessions, input.now),
  ).length + Math.max(0, Math.trunc(input.chatPendingCount) || 0)
    + (input.voicePending ? 1 : 0);

  const result = (phase: AssistantPhase) => ({ phase, activeTasks, reviewCount });
  if (reviewCount > 0 || input.voiceStatus === "awaiting-confirmation" || sessions.some((s) => AWAITING.has(s.status))) {
    return result("awaiting-approval");
  }
  if (input.voiceStatus === "listening") return result("listening");
  if (input.playback === "speaking") return result("speaking");
  if (input.chatStreaming || input.voiceStatus === "processing"
    || input.playback === "preparing") return result("processing");
  if (sessions.some((s) => s.status === "running")) return result("running");
  if (activeTasks > 0) return result("processing");
  if (input.voiceError || input.chatError) return result("error");

  // A short notice reflects a recorded terminal event, not a fake progress timer.
  const latest = input.history.reduce<ActivityResult | undefined>((best, item) => {
    if (!Number.isFinite(item.endedAt) || item.endedAt > input.now) return best;
    return !best || item.endedAt > best.endedAt ? item : best;
  }, undefined);
  if (latest && input.now - latest.endedAt < TERMINAL_NOTICE_MS) {
    if (latest.status === "cancelled") return result("cancelled");
    if (FAILED.has(latest.status)) return result("error");
  }
  return result("idle");
}
