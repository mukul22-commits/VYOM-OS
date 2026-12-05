/* VYOM AI Receptionist & Communication Engine.
   Pure deterministic policy evaluation + audited message intake, triage
   application, human-authorized reply sending, escalation, and task creation.
   Security invariant: AI drafts never send autonomously — every outbound reply
   requires an explicit human authorization step. */

import { audit } from "@/core/security/audit-log";
import { personalOS } from "@/core/personal";
import { commsStore } from "./store";
import type {
  CommChannel,
  CommMessage,
  Contact,
  ContactTier,
  PolicyEvaluation,
  ReceptionistEvent,
  ReceptionistPolicy,
  ReceptionistTriageResult,
} from "./types";

function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function isWithinQuietHours(
  now: Date,
  startHour: number,
  endHour: number
): boolean {
  const hour = now.getHours();
  if (startHour === endHour) return false;
  if (startHour < endHour) {
    return hour >= startHour && hour < endHour;
  }
  return hour >= startHour || hour < endHour;
}

/** Deterministic policy gate — runs on every incoming message before any AI call. */
export function evaluateReceptionistPolicy(
  input: { subject: string; body: string; channel: CommChannel },
  contact: Contact | null,
  policy: ReceptionistPolicy,
  now = new Date()
): PolicyEvaluation {
  if (contact?.tier === "blocked") {
    return {
      folder: "archived",
      status: "archived",
      urgency: "low",
      decision: "blocked",
      rationale: `Sender ${contact.handle} is on the blocked directory.`,
      escalationReason: null,
      eligibleForAiDraft: false,
    };
  }

  if (policy.mode === "off") {
    return {
      folder: "inbox",
      status: "unread",
      urgency: "normal",
      decision: "received",
      rationale: "Receptionist mode is off; routed straight to inbox.",
      escalationReason: null,
      eligibleForAiDraft: false,
    };
  }

  const combined = `${input.subject} ${input.body}`.toLowerCase();
  const matchedKeyword = policy.escalationKeywords.find(
    (kw) => kw.trim().length > 0 && combined.includes(kw.toLowerCase())
  );

  if (contact?.tier === "vip" && policy.vipAlwaysEscalate) {
    return {
      folder: "escalated",
      status: "escalated",
      urgency: "high",
      decision: "escalated",
      rationale: `VIP contact (${contact.name}) escalated under policy.`,
      escalationReason: `VIP sender: ${contact.name}`,
      eligibleForAiDraft: policy.mode === "auto-draft" || policy.mode === "strict-gate",
    };
  }

  if (matchedKeyword) {
    return {
      folder: "escalated",
      status: "escalated",
      urgency: "high",
      decision: "escalated",
      rationale: `Matched escalation keyword "${matchedKeyword}".`,
      escalationReason: `Escalation keyword matched: ${matchedKeyword}`,
      eligibleForAiDraft: policy.mode === "auto-draft" || policy.mode === "strict-gate",
    };
  }

  if (
    policy.quietHoursEnabled &&
    isWithinQuietHours(now, policy.quietStartHour, policy.quietEndHour)
  ) {
    return {
      folder: "inbox",
      status: "unread",
      urgency: "low",
      decision: "held-quiet-hours",
      rationale: `Held during quiet hours (${policy.quietStartHour}:00–${policy.quietEndHour}:00).`,
      escalationReason: null,
      eligibleForAiDraft: policy.mode === "auto-draft",
    };
  }

  return {
    folder: "inbox",
    status: "unread",
    urgency: "normal",
    decision: "received",
    rationale:
      policy.mode === "strict-gate"
        ? "Strict gate active: requires explicit review before reply."
        : `Queued under ${policy.mode} receptionist policy.`,
    escalationReason: null,
    eligibleForAiDraft: policy.mode === "auto-draft" || policy.mode === "strict-gate",
  };
}

export async function findContactByHandle(handle: string): Promise<Contact | null> {
  const norm = handle.trim().toLowerCase();
  if (!norm) return null;
  const contacts = await commsStore.listContacts();
  return contacts.find((c) => c.handle.trim().toLowerCase() === norm) ?? null;
}

export async function upsertContact(input: {
  id?: string;
  name: string;
  handle: string;
  channel: CommChannel;
  tier: ContactTier;
  organization?: string;
  notes?: string;
}): Promise<Contact> {
  const name = input.name.trim();
  const handle = input.handle.trim();
  if (!name) throw new Error("contact name is required");
  if (!handle) throw new Error("contact handle is required");
  const now = Date.now();
  const existing = input.id
    ? (await commsStore.listContacts()).find((c) => c.id === input.id)
    : await findContactByHandle(handle);

  const contact: Contact = {
    id: existing?.id ?? input.id ?? uid("ct"),
    name,
    handle,
    channel: input.channel,
    tier: input.tier,
    organization: input.organization?.trim() || undefined,
    notes: input.notes?.trim() || undefined,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  await commsStore.saveContact(contact);
  return contact;
}

export async function receiveMessage(
  input: {
    channel: CommChannel;
    senderName: string;
    senderHandle: string;
    subject: string;
    body: string;
  },
  now = new Date()
): Promise<{ message: CommMessage; evaluation: PolicyEvaluation }> {
  const senderName = input.senderName.trim();
  const senderHandle = input.senderHandle.trim();
  const subject = input.subject.trim() || "(no subject)";
  const body = input.body.trim();
  if (!senderName || !senderHandle) throw new Error("sender name and handle are required");
  if (!body) throw new Error("message body is required");

  const [contact, policy] = await Promise.all([
    findContactByHandle(senderHandle),
    commsStore.getPolicy(),
  ]);

  const evaluation = evaluateReceptionistPolicy(
    { subject, body, channel: input.channel },
    contact,
    policy,
    now
  );

  const message = await commsStore.saveMessage({
    id: uid("msg"),
    channel: input.channel,
    senderName,
    senderHandle,
    contactId: contact?.id ?? null,
    subject,
    body,
    receivedAt: now.getTime(),
    folder: evaluation.folder,
    status: evaluation.status,
    urgency: evaluation.urgency,
    category: "inquiry",
    aiSummary: null,
    aiDraftReply: null,
    sentReply: null,
    sentAt: null,
    escalationReason: evaluation.escalationReason,
    linkedTaskId: null,
    encrypted: false,
  });

  await recordDecision({
    messageId: message.id,
    senderName: message.senderName,
    decision: evaluation.decision,
    rationale: evaluation.rationale,
    policyMode: policy.mode,
    approvedByHuman: false,
  });

  audit("comms", `intake:${evaluation.decision}`, {
    ok: true,
    detail: `${message.channel} from ${message.senderHandle}`,
  });

  return { message, evaluation };
}

export async function applyTriageOutput(
  messageId: string,
  triage: ReceptionistTriageResult
): Promise<CommMessage | null> {
  const msg = await commsStore.getMessage(messageId);
  if (!msg) return null;
  const policy = await commsStore.getPolicy();

  const shouldArchiveSpam =
    policy.autoArchiveSpam && triage.category === "spam" && triage.recommendedAction === "archive";
  const shouldEscalate =
    triage.recommendedAction === "escalate" ||
    triage.urgency === "critical" ||
    msg.folder === "escalated";

  const updated = await commsStore.saveMessage({
    ...msg,
    category: triage.category,
    urgency: triage.urgency,
    aiSummary: triage.summary,
    aiDraftReply: triage.draftReply || null,
    folder: shouldArchiveSpam ? "archived" : shouldEscalate ? "escalated" : "inbox",
    status: shouldArchiveSpam
      ? "archived"
      : shouldEscalate
        ? "escalated"
        : triage.draftReply
          ? "draft-ready"
          : msg.status,
    escalationReason:
      triage.escalationReason ?? msg.escalationReason ?? (shouldEscalate ? "AI receptionist flagged for operator review" : null),
  });

  await recordDecision({
    messageId: updated.id,
    senderName: updated.senderName,
    decision: shouldArchiveSpam
      ? "archived"
      : shouldEscalate
        ? "escalated"
        : updated.aiDraftReply
          ? "drafted"
          : "triaged",
    rationale: `${triage.category}/${triage.urgency}: ${triage.summary}`,
    policyMode: policy.mode,
    approvedByHuman: false,
  });

  audit("comms", "receptionist:triage", {
    ok: true,
    detail: `${updated.id} -> ${updated.status}`,
  });
  return updated;
}

/** Explicit human authorization is mandatory before any reply is marked sent. */
export async function authorizeAndSendReply(
  messageId: string,
  replyBody: string
): Promise<CommMessage | null> {
  const text = replyBody.trim();
  if (!text) throw new Error("reply body cannot be empty");
  const msg = await commsStore.getMessage(messageId);
  if (!msg) return null;
  const policy = await commsStore.getPolicy();

  const updated = await commsStore.saveMessage({
    ...msg,
    sentReply: text,
    sentAt: Date.now(),
    folder: "handled",
    status: "replied",
  });

  await recordDecision({
    messageId: updated.id,
    senderName: updated.senderName,
    decision: "approved-send",
    rationale: `Human operator authorized reply (${text.length} chars).`,
    policyMode: policy.mode,
    approvedByHuman: true,
  });

  audit("comms", "reply-authorized", {
    ok: true,
    detail: `${updated.id} to ${updated.senderHandle}`,
  });
  return updated;
}

export async function dismissDraft(messageId: string): Promise<CommMessage | null> {
  const msg = await commsStore.getMessage(messageId);
  if (!msg) return null;
  const policy = await commsStore.getPolicy();
  const updated = await commsStore.saveMessage({
    ...msg,
    aiDraftReply: null,
    status: msg.folder === "escalated" ? "escalated" : "unread",
  });
  await recordDecision({
    messageId: updated.id,
    senderName: updated.senderName,
    decision: "rejected-draft",
    rationale: "Operator dismissed AI-proposed draft reply.",
    policyMode: policy.mode,
    approvedByHuman: true,
  });
  audit("comms", "draft-dismissed", { ok: true, detail: messageId });
  return updated;
}

export async function escalateMessage(
  messageId: string,
  reason: string
): Promise<CommMessage | null> {
  const msg = await commsStore.getMessage(messageId);
  if (!msg) return null;
  const policy = await commsStore.getPolicy();
  const updated = await commsStore.saveMessage({
    ...msg,
    folder: "escalated",
    status: "escalated",
    urgency: msg.urgency === "low" ? "high" : msg.urgency,
    escalationReason: reason.trim() || "Escalated for operator review",
  });
  await recordDecision({
    messageId: updated.id,
    senderName: updated.senderName,
    decision: "escalated",
    rationale: updated.escalationReason ?? "Escalated",
    policyMode: policy.mode,
    approvedByHuman: true,
  });
  audit("comms", "message-escalated", { ok: true, detail: messageId });
  return updated;
}

export async function archiveMessage(messageId: string): Promise<CommMessage | null> {
  const msg = await commsStore.getMessage(messageId);
  if (!msg) return null;
  const policy = await commsStore.getPolicy();
  const updated = await commsStore.saveMessage({
    ...msg,
    folder: "archived",
    status: "archived",
  });
  await recordDecision({
    messageId: updated.id,
    senderName: updated.senderName,
    decision: "archived",
    rationale: "Archived by operator.",
    policyMode: policy.mode,
    approvedByHuman: true,
  });
  audit("comms", "message-archived", { ok: true, detail: messageId });
  return updated;
}

export async function convertMessageToTask(messageId: string): Promise<{
  message: CommMessage;
  taskId: string;
} | null> {
  const msg = await commsStore.getMessage(messageId);
  if (!msg) return null;
  const policy = await commsStore.getPolicy();
  const task = await personalOS.tasks.create({
    title: `Reply to ${msg.senderName}: ${msg.subject}`,
    detail: msg.aiSummary ?? msg.body.slice(0, 280),
  });
  const updated = await commsStore.saveMessage({
    ...msg,
    linkedTaskId: task.id,
  });
  await recordDecision({
    messageId: updated.id,
    senderName: updated.senderName,
    decision: "converted-task",
    rationale: `Created Personal OS task ${task.id}.`,
    policyMode: policy.mode,
    approvedByHuman: true,
  });
  audit("comms", "converted-to-task", { ok: true, detail: `${messageId}->${task.id}` });
  return { message: updated, taskId: task.id };
}

async function recordDecision(
  ev: Omit<ReceptionistEvent, "id" | "ts">
): Promise<void> {
  await commsStore.recordEvent({
    id: uid("ev"),
    ts: Date.now(),
    ...ev,
  });
}
