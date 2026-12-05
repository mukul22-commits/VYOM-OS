/* AgentOS store — live session status, pending approvals, and history for UI.
   The executor emits events; the manager pipes them here. */

import { create } from "zustand";
import type { AgentStatus, PendingApproval, TaskResult } from "./types";

export interface SessionInfo {
  taskId: string;
  agentId: string;
  agentName: string;
  goal: string;
  status: AgentStatus;
  startedAt: number;
}

interface AgentOSState {
  sessions: Record<string, SessionInfo>;
  approvals: PendingApproval[];
  history: TaskResult[];
  upsertSession: (s: SessionInfo) => void;
  setStatus: (taskId: string, status: AgentStatus) => void;
  addApproval: (a: PendingApproval) => void;
  removeApproval: (id: string) => void;
  pushHistory: (r: TaskResult) => void;
  clearHistory: () => void;
}

export const useAgentOSStore = create<AgentOSState>((set) => ({
  sessions: {},
  approvals: [],
  history: [],

  upsertSession: (session) =>
    set((s) => ({ sessions: { ...s.sessions, [session.taskId]: session } })),

  setStatus: (taskId, status) =>
    set((s) => ({
      sessions: s.sessions[taskId]
        ? { ...s.sessions, [taskId]: { ...s.sessions[taskId], status } }
        : s.sessions,
    })),

  addApproval: (approval) =>
    set((s) => ({ approvals: [...s.approvals, approval] })),

  removeApproval: (id) =>
    set((s) => ({ approvals: s.approvals.filter((a) => a.id !== id) })),

  pushHistory: (result) =>
    set((s) => ({ history: [result, ...s.history].slice(0, 100) })),

  clearHistory: () => set({ history: [] }),
}));