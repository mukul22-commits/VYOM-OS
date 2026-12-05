import { describe, expect, it, beforeEach } from "vitest";
import { vault } from "../core/security/vault";
import { personalStore } from "../core/personal/store";
import {
  commsStore,
  DEFAULT_RECEPTIONIST_POLICY,
  evaluateReceptionistPolicy,
  isWithinQuietHours,
  upsertContact,
  receiveMessage,
  applyTriageOutput,
  authorizeAndSendReply,
  dismissDraft,
  escalateMessage,
  archiveMessage,
  convertMessageToTask,
} from "../core/comms";

const SECRET = "test comms vault secret 99";

beforeEach(async () => {
  await vault.wipe();
  await vault.create(SECRET);
  await commsStore.clearAll();
  await personalStore.clearAll();
  await commsStore.savePolicy({ ...DEFAULT_RECEPTIONIST_POLICY });
});

describe("AI Receptionist — policy evaluation", () => {
  it("handles overnight quiet hours correctly", () => {
    const lateNight = new Date(2026, 10, 30, 23, 30);
    const earlyMorning = new Date(2026, 10, 30, 6, 15);
    const midday = new Date(2026, 10, 30, 14, 0);
    expect(isWithinQuietHours(lateNight, 22, 7)).toBe(true);
    expect(isWithinQuietHours(earlyMorning, 22, 7)).toBe(true);
    expect(isWithinQuietHours(midday, 22, 7)).toBe(false);
  });

  it("blocks messages from blocked contacts immediately", async () => {
    await upsertContact({
      name: "Spammer",
      handle: "spam@bad.example",
      channel: "email",
      tier: "blocked",
    });
    const { message, evaluation } = await receiveMessage({
      channel: "email",
      senderName: "Spammer",
      senderHandle: "spam@bad.example",
      subject: "Urgent offer",
      body: "Click here",
    });
    expect(evaluation.decision).toBe("blocked");
    expect(evaluation.eligibleForAiDraft).toBe(false);
    expect(message.folder).toBe("archived");
    expect(message.encrypted).toBe(true);
  });

  it("escalates VIP contacts under vipAlwaysEscalate policy", async () => {
    await upsertContact({
      name: "Elena Vance",
      handle: "elena@partner.io",
      channel: "email",
      tier: "vip",
      organization: "Partner Co",
    });
    const { message, evaluation } = await receiveMessage({
      channel: "email",
      senderName: "Elena Vance",
      senderHandle: "elena@partner.io",
      subject: "Quick sync",
      body: "Can we meet tomorrow morning?",
    });
    expect(evaluation.decision).toBe("escalated");
    expect(message.folder).toBe("escalated");
    expect(message.status).toBe("escalated");
    expect(message.escalationReason).toContain("VIP");
  });

  it("escalates messages matching policy keywords", async () => {
    const { message, evaluation } = await receiveMessage({
      channel: "chat",
      senderName: "SecOps",
      senderHandle: "@secops",
      subject: "Alert",
      body: "Potential security incident on staging host.",
    });
    expect(evaluation.decision).toBe("escalated");
    expect(message.escalationReason).toContain("incident");
  });

  it("holds non-VIP messages during quiet hours", () => {
    const policy = { ...DEFAULT_RECEPTIONIST_POLICY, quietHoursEnabled: true };
    const evalRes = evaluateReceptionistPolicy(
      { subject: "Newsletter", body: "Weekly digest", channel: "email" },
      null,
      policy,
      new Date(2026, 10, 30, 23, 0)
    );
    expect(evalRes.decision).toBe("held-quiet-hours");
    expect(evalRes.urgency).toBe("low");
  });
});

describe("AI Receptionist — triage, authorization & task workflows", () => {
  it("applies AI triage output and requires human authorization before sending", async () => {
    const { message } = await receiveMessage({
      channel: "email",
      senderName: "Alex Rivera",
      senderHandle: "alex@studio.dev",
      subject: "Project timeline",
      body: "Could you confirm Thursday afternoon for the architecture review?",
    });

    const triaged = await applyTriageOutput(message.id, {
      category: "scheduling",
      urgency: "normal",
      summary: "Alex requests confirmation for Thursday afternoon review.",
      recommendedAction: "draft-reply",
      draftReply: "Hi Alex, Thursday afternoon works well for the architecture review.",
      escalationReason: null,
    });

    expect(triaged?.status).toBe("draft-ready");
    expect(triaged?.sentReply).toBeNull();

    const sent = await authorizeAndSendReply(
      message.id,
      "Hi Alex, confirmed for Thursday at 2pm."
    );
    expect(sent?.status).toBe("replied");
    expect(sent?.folder).toBe("handled");
    expect(sent?.sentReply).toContain("confirmed");

    const events = await commsStore.listEvents();
    expect(events.some((e) => e.decision === "approved-send" && e.approvedByHuman)).toBe(true);
  });

  it("supports dismissing drafts, manual escalation, archiving, and converting to Personal OS task", async () => {
    const { message } = await receiveMessage({
      channel: "email",
      senderName: "Taylor",
      senderHandle: "taylor@acme.co",
      subject: "Deliverable review",
      body: "Please send the Q4 spec.",
    });

    await applyTriageOutput(message.id, {
      category: "inquiry",
      urgency: "normal",
      summary: "Requests Q4 spec.",
      recommendedAction: "draft-reply",
      draftReply: "Draft text",
      escalationReason: null,
    });

    const dismissed = await dismissDraft(message.id);
    expect(dismissed?.aiDraftReply).toBeNull();
    expect(dismissed?.status).toBe("unread");

    const escalated = await escalateMessage(message.id, "Needs executive review");
    expect(escalated?.folder).toBe("escalated");

    const converted = await convertMessageToTask(message.id);
    expect(converted?.taskId).toBeTruthy();
    const tasks = await personalStore.listTasks();
    expect(tasks.some((t) => t.id === converted?.taskId)).toBe(true);

    const archived = await archiveMessage(message.id);
    expect(archived?.folder).toBe("archived");
  });

  it("supports phone-call, sms, and whatsapp personal assistant channels", async () => {
    for (const channel of ["phone-call", "sms", "whatsapp"] as const) {
      const { message } = await receiveMessage({
        channel,
        senderName: `Caller ${channel}`,
        senderHandle: "+1-555-0100",
        subject: `Incoming ${channel}`,
        body: `Test ${channel} message for personal assistant.`,
      });
      expect(message.channel).toBe(channel);
      expect(message.encrypted).toBe(true);
    }
    const items = await commsStore.listMessages();
    expect(items.some((m) => m.channel === "phone-call")).toBe(true);
    expect(items.some((m) => m.channel === "sms")).toBe(true);
    expect(items.some((m) => m.channel === "whatsapp")).toBe(true);
  });
});
