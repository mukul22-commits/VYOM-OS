/* VYOM Communication & AI Receptionist — domain types.
   Covers Priority 2 (Personal AI Communication) and Priority 3 (AI Receptionist):
   unified multi-channel messages, contact identity tiers, policy-controlled
   receptionist routing, escalation, and audited decision history. */

export type CommChannel =
  | "phone-call"
  | "sms"
  | "whatsapp"
  | "email"
  | "chat"
  | "voice-note"
  | "calendar-invite";
export type CommFolder = "inbox" | "escalated" | "handled" | "archived";
export type CommStatus = "unread" | "draft-ready" | "escalated" | "replied" | "archived";
export type CommUrgency = "low" | "normal" | "high" | "critical";
export type CommCategory =
  | "scheduling"
  | "inquiry"
  | "billing"
  | "security"
  | "personal"
  | "spam";

export type ContactTier = "vip" | "known" | "unknown" | "blocked";
export type ReceptionistMode = "off" | "triage-only" | "auto-draft" | "strict-gate";
export type PersonaTone = "concise-executive" | "warm-professional" | "technical";

export interface Contact {
  id: string;
  name: string;
  handle: string;
  channel: CommChannel;
  tier: ContactTier;
  organization?: string;
  notes?: string;
  createdAt: number;
  updatedAt: number;
}

export interface CommMessage {
  id: string;
  channel: CommChannel;
  senderName: string;
  senderHandle: string;
  contactId: string | null;
  subject: string;
  body: string;
  receivedAt: number;
  folder: CommFolder;
  status: CommStatus;
  urgency: CommUrgency;
  category: CommCategory;
  aiSummary: string | null;
  aiDraftReply: string | null;
  sentReply: string | null;
  sentAt: number | null;
  escalationReason: string | null;
  linkedTaskId: string | null;
  encrypted: boolean;
}

export interface ReceptionistPolicy {
  mode: ReceptionistMode;
  personaTone: PersonaTone;
  vipAlwaysEscalate: boolean;
  autoArchiveSpam: boolean;
  quietHoursEnabled: boolean;
  quietStartHour: number; // 0-23
  quietEndHour: number; // 0-23
  escalationKeywords: string[];
  updatedAt: number;
}

export type ReceptionistDecisionKind =
  | "received"
  | "triaged"
  | "drafted"
  | "escalated"
  | "held-quiet-hours"
  | "blocked"
  | "approved-send"
  | "rejected-draft"
  | "archived"
  | "converted-task";

export interface ReceptionistEvent {
  id: string;
  ts: number;
  messageId: string;
  senderName: string;
  decision: ReceptionistDecisionKind;
  rationale: string;
  policyMode: ReceptionistMode;
  approvedByHuman: boolean;
}

export interface ReceptionistTriageResult {
  category: CommCategory;
  urgency: CommUrgency;
  summary: string;
  recommendedAction: "draft-reply" | "escalate" | "archive" | "review";
  draftReply: string;
  escalationReason: string | null;
}

export interface PolicyEvaluation {
  folder: CommFolder;
  status: CommStatus;
  urgency: CommUrgency;
  decision: ReceptionistDecisionKind;
  rationale: string;
  escalationReason: string | null;
  eligibleForAiDraft: boolean;
}
