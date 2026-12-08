"use client";

/* VYOM Communication Hub, Call Screener & AI Personal Assistant.
   Tabs:
   - Inbox: unified phone calls, SMS, WhatsApp, email & chat threads, AI summary,
     AI Voice ID playback (ibbx9zDYGvLgtYzRbqqG), editable draft reply,
     explicit human authorization before sending/calling back, escalate, task link.
   - Receptionist: escalation queue + user-defined call/message response policy.
   - Contacts: identity directory (VIP / Known / Unknown / Blocked).
   - Decision Log: audited history of every receptionist triage & human action. */

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Archive,
  Bot,
  Check,
  History,
  Inbox,
  ListTodo,
  PhoneCall,
  Plus,
  Send,
  ShieldAlert,
  Trash2,
  Users,
  Volume2,
  X,
} from "lucide-react";
import { useCommsStore } from "@/stores/comms";
import { useShellStore } from "@/stores/shell";
import { useAiStore } from "@/stores/ai";
import { tts } from "@/core/voice/tts";
import type {
  CommChannel,
  CommMessage,
  ContactTier,
  PersonaTone,
  ReceptionistMode,
} from "@/core/comms";

type Tab = "inbox" | "receptionist" | "contacts" | "history";
type FolderFilter = "all" | "calls" | "inbox" | "escalated" | "draft-ready" | "handled";

const TABS: { id: Tab; label: string }[] = [
  { id: "inbox", label: "CALLS & MESSAGES" },
  { id: "receptionist", label: "AI RECEPTIONIST" },
  { id: "contacts", label: "CONTACTS" },
  { id: "history", label: "DECISION LOG" },
];

function channelBadge(ch: CommChannel): string {
  switch (ch) {
    case "phone-call":
      return "PHONE CALL";
    case "sms":
      return "SMS";
    case "whatsapp":
      return "WHATSAPP";
    case "voice-note":
      return "VOICE NOTE";
    case "calendar-invite":
      return "INVITE";
    case "chat":
      return "CHAT";
    default:
      return "EMAIL";
  }
}

export function CommsPanel() {
  const closePanel = useShellStore((s) => s.closePanel);
  const voiceConfig = useAiStore((s) => s.config?.voice);
  const messages = useCommsStore((s) => s.messages);
  const contacts = useCommsStore((s) => s.contacts);
  const policy = useCommsStore((s) => s.policy);
  const events = useCommsStore((s) => s.events);
  const selectedId = useCommsStore((s) => s.selectedId);
  const triagingId = useCommsStore((s) => s.triagingId);
  const triageError = useCommsStore((s) => s.triageError);

  const refresh = useCommsStore((s) => s.refresh);
  const selectMessage = useCommsStore((s) => s.selectMessage);
  const receiveMessage = useCommsStore((s) => s.receiveMessage);
  const runAiTriage = useCommsStore((s) => s.runAiTriage);
  const authorizeSend = useCommsStore((s) => s.authorizeSend);
  const dismissDraft = useCommsStore((s) => s.dismissDraft);
  const escalate = useCommsStore((s) => s.escalate);
  const archive = useCommsStore((s) => s.archive);
  const convertToTask = useCommsStore((s) => s.convertToTask);
  const saveContact = useCommsStore((s) => s.saveContact);
  const deleteContact = useCommsStore((s) => s.deleteContact);
  const savePolicy = useCommsStore((s) => s.savePolicy);
  const clearError = useCommsStore((s) => s.clearError);

  const [tab, setTab] = useState<Tab>("inbox");
  const [filter, setFilter] = useState<FolderFilter>("all");
  const [search, setSearch] = useState("");
  const [showIntake, setShowIntake] = useState(false);

  // Inbound call / message intake form
  const [inChannel, setInChannel] = useState<CommChannel>("phone-call");
  const [inName, setInName] = useState("");
  const [inHandle, setInHandle] = useState("");
  const [inSubject, setInSubject] = useState("");
  const [inBody, setInBody] = useState("");
  const [inAutoTriage, setInAutoTriage] = useState(true);

  // Reply composer
  const [replyText, setReplyText] = useState("");

  // Contact form
  const [cName, setCName] = useState("");
  const [cHandle, setCHandle] = useState("");
  const [cChannel, setCChannel] = useState<CommChannel>("phone-call");
  const [cTier, setCTier] = useState<ContactTier>("known");
  const [cOrg, setCOrg] = useState("");

  // Policy keywords input
  const [keywordsText, setKeywordsText] = useState("");

  useEffect(() => {
    void refresh();
    void useAiStore.getState().fetchConfig();
  }, [refresh]);

  useEffect(() => {
    setKeywordsText(policy.escalationKeywords.join(", "));
  }, [policy.escalationKeywords]);

  const selected: CommMessage | null = useMemo(
    () => messages.find((m) => m.id === selectedId) ?? null,
    [messages, selectedId]
  );

  useEffect(() => {
    if (!selected) {
      setReplyText("");
      return;
    }
    setReplyText(selected.aiDraftReply ?? selected.sentReply ?? "");
  }, [selected]);

  const filteredMessages = useMemo(() => {
    const q = search.trim().toLowerCase();
    return messages.filter((m) => {
      if (filter === "calls" && m.channel !== "phone-call" && m.channel !== "voice-note") return false;
      if (filter === "inbox" && m.folder !== "inbox") return false;
      if (filter === "escalated" && m.folder !== "escalated") return false;
      if (filter === "draft-ready" && m.status !== "draft-ready") return false;
      if (filter === "handled" && m.folder !== "handled" && m.folder !== "archived") return false;
      if (!q) return true;
      return (
        m.senderName.toLowerCase().includes(q) ||
        m.senderHandle.toLowerCase().includes(q) ||
        m.subject.toLowerCase().includes(q) ||
        m.body.toLowerCase().includes(q)
      );
    });
  }, [messages, filter, search]);

  const escalatedCount = useMemo(
    () => messages.filter((m) => m.folder === "escalated").length,
    [messages]
  );
  const unreadCount = useMemo(
    () => messages.filter((m) => m.status === "unread" || m.status === "draft-ready").length,
    [messages]
  );

  const handleIntakeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inName.trim() || !inHandle.trim() || !inBody.trim()) return;
    await receiveMessage({
      channel: inChannel,
      senderName: inName,
      senderHandle: inHandle,
      subject: inSubject,
      body: inBody,
      autoTriage: inAutoTriage,
    });
    setInName("");
    setInHandle("");
    setInSubject("");
    setInBody("");
    setShowIntake(false);
  };

  const handleQuickIncomingCall = async () => {
    await receiveMessage({
      channel: "phone-call",
      senderName: "Alex Rivera",
      senderHandle: "+1-415-555-0148",
      subject: "Incoming Call: Q4 Partnership Sync",
      body: "Hi, calling to confirm if tomorrow at 3:00 PM works for a 20-minute review of the launch timeline.",
      autoTriage: true,
    });
  };

  const handleAddContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cName.trim() || !cHandle.trim()) return;
    await saveContact({
      name: cName,
      handle: cHandle,
      channel: cChannel,
      tier: cTier,
      organization: cOrg,
    });
    setCName("");
    setCHandle("");
    setCOrg("");
  };

  const activeVoiceId = voiceConfig?.id ?? "ibbx9zDYGvLgtYzRbqqG";

  return (
    <div
      className="modal settings-modal vyom-wide-modal"
      onClick={(e) => e.stopPropagation()}
      role="dialog"
      aria-label="VYOM Personal Assistant for Calls, Messages and AI Receptionist"
    >
      <div className="modal-title">
        <Inbox size={16} />
        <span>CALLS, MESSAGES &amp; AI ASSISTANT</span>
        <span className="vyom-meta-inline tabular-nums">
          {unreadCount} active · {escalatedCount} escalated · Voice {activeVoiceId.slice(0, 8)}…
        </span>
        <button className="modal-close" onClick={closePanel} aria-label="Close">
          <X size={14} />
        </button>
      </div>

      <div className="personal-tabs">
        <div role="tablist" aria-label="Communications sections" className="flex flex-wrap items-center gap-1.5">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              className={`action-btn tiny ${tab === t.id ? "selected" : ""}`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
              {t.id === "receptionist" && escalatedCount > 0 ? ` (${escalatedCount})` : ""}
            </button>
          ))}
        </div>
        <div className="vyom-tabs-spacer" />
        <button
          type="button"
          className="action-btn tiny"
          onClick={() => {
            setTab("inbox");
            void handleQuickIncomingCall();
          }}
          title="Test incoming phone call screening + AI voice draft"
        >
          <PhoneCall size={12} /> TEST CALL
        </button>
        <button
          type="button"
          className="action-btn tiny"
          onClick={() => {
            setTab("inbox");
            setShowIntake((v) => !v);
          }}
        >
          <Plus size={12} /> LOG CALL / MSG
        </button>
      </div>

      {triageError && (
        <div className="vyom-error-banner">
          <AlertTriangle size={14} />
          <span>{triageError}</span>
          <button className="action-btn tiny" onClick={clearError}>
            DISMISS
          </button>
        </div>
      )}

      {tab === "inbox" && (
        <div className="vyom-comms-body">
          {showIntake && (
            <form className="vyom-intake-form" onSubmit={(e) => void handleIntakeSubmit(e)}>
              <div className="settings-group-label">Receive Call, SMS, WhatsApp, or Email</div>
              <div className="vyom-form-grid">
                <select
                  className="vyom-select"
                  value={inChannel}
                  onChange={(e) => setInChannel(e.target.value as CommChannel)}
                >
                  <option value="phone-call">Phone Call</option>
                  <option value="sms">SMS</option>
                  <option value="whatsapp">WhatsApp</option>
                  <option value="email">Email</option>
                  <option value="chat">Chat</option>
                  <option value="voice-note">Voice Note</option>
                  <option value="calendar-invite">Calendar Invite</option>
                </select>
                <input
                  className="personal-input"
                  placeholder="Caller / Sender name"
                  value={inName}
                  onChange={(e) => setInName(e.target.value)}
                />
                <input
                  className="personal-input"
                  placeholder="Phone, email or handle"
                  value={inHandle}
                  onChange={(e) => setInHandle(e.target.value)}
                />
                <input
                  className="personal-input"
                  placeholder="Call topic / Subject"
                  value={inSubject}
                  onChange={(e) => setInSubject(e.target.value)}
                />
              </div>
              <textarea
                className="vyom-textarea"
                rows={3}
                placeholder="Call transcript, voicemail, SMS or email content…"
                value={inBody}
                onChange={(e) => setInBody(e.target.value)}
              />
              <div className="vyom-form-actions">
                <label className="vyom-check-label">
                  <input
                    type="checkbox"
                    checked={inAutoTriage}
                    onChange={(e) => setInAutoTriage(e.target.checked)}
                  />
                  <span>Run AI Personal Assistant screening &amp; reply draft</span>
                </label>
                <div className="vyom-btn-row">
                  <button type="button" className="glass-btn" onClick={() => setShowIntake(false)}>
                    CANCEL
                  </button>
                  <button
                    type="submit"
                    className="agent-run"
                    disabled={!inName.trim() || !inHandle.trim() || !inBody.trim()}
                  >
                    RECEIVE
                  </button>
                </div>
              </div>
            </form>
          )}

          <div className="vyom-filter-bar">
            <input
              className="personal-input"
              placeholder="Search caller, sender, subject, or content…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <div className="vyom-btn-row">
              {(["all", "calls", "inbox", "escalated", "draft-ready", "handled"] as FolderFilter[]).map((f) => (
                <button
                  key={f}
                  className={`action-btn tiny ${filter === f ? "selected" : ""}`}
                  onClick={() => setFilter(f)}
                >
                  {f.toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          <div className="vyom-split-grid">
            <div className="vyom-thread-list">
              {filteredMessages.length === 0 ? (
                <div className="vyom-empty-state compact">
                  <div className="vyom-empty-title">No calls or messages in this view</div>
                  <div className="vyom-empty-sub">
                    Log an inbound call, SMS, WhatsApp, or email — or click TEST CALL to test AI screening &amp; reply playback.
                  </div>
                  <div className="vyom-btn-row">
                    <button className="action-btn tiny" onClick={() => void handleQuickIncomingCall()}>
                      <PhoneCall size={11} /> TEST CALL
                    </button>
                    <button className="action-btn tiny" onClick={() => setShowIntake(true)}>
                      LOG CALL / MSG
                    </button>
                  </div>
                </div>
              ) : (
                filteredMessages.map((m) => (
                  <button
                    key={m.id}
                    className={`vyom-thread-item ${selected?.id === m.id ? "selected" : ""}`}
                    onClick={() => selectMessage(m.id)}
                  >
                    <div className="vyom-thread-top">
                      <span className="vyom-thread-sender">{m.senderName}</span>
                      <span className={`vyom-urgency ${m.urgency}`}>{m.urgency.toUpperCase()}</span>
                    </div>
                    <div className="vyom-thread-subj">{m.subject}</div>
                    <div className="vyom-thread-meta">
                      {channelBadge(m.channel)} · {m.category} · {m.status}
                      {m.encrypted ? " · encrypted" : ""}
                    </div>
                  </button>
                ))
              )}
            </div>

            <div className="vyom-thread-detail">
              {!selected ? (
                <div className="vyom-empty-state compact">
                  <div className="vyom-empty-sub">Select a call or message to inspect details, listen via AI voice, and authorize replies.</div>
                </div>
              ) : (
                <div className="vyom-detail-inner">
                  <div className="vyom-detail-head">
                    <div>
                      <div className="vyom-detail-subj">{selected.subject}</div>
                      <div className="vyom-thread-meta">
                        From {selected.senderName} ({selected.senderHandle}) · {channelBadge(selected.channel)} ·{" "}
                        {new Date(selected.receivedAt).toLocaleString()}
                      </div>
                    </div>
                    <div className="vyom-btn-row">
                      <button
                        className="action-btn tiny"
                        disabled={triagingId === selected.id}
                        onClick={() => void runAiTriage(selected.id)}
                      >
                        <Bot size={12} />
                        {triagingId === selected.id ? "SCREENING…" : "AI DRAFT REPLY"}
                      </button>
                      <button
                        className="action-btn tiny"
                        onClick={() =>
                          tts.speak(
                            selected.aiSummary ??
                              `${channelBadge(selected.channel)} from ${selected.senderName}. ${selected.body}`,
                            { voiceId: activeVoiceId }
                          )
                        }
                        title={`Read aloud with AI Voice (${activeVoiceId})`}
                      >
                        <Volume2 size={12} /> READ ALOUD
                      </button>
                      <button
                        className="action-btn tiny"
                        onClick={() => void escalate(selected.id, "Escalated manually by operator")}
                      >
                        <ShieldAlert size={12} /> ESCALATE
                      </button>
                      <button
                        className="action-btn tiny"
                        disabled={Boolean(selected.linkedTaskId)}
                        onClick={() => void convertToTask(selected.id)}
                      >
                        <ListTodo size={12} />
                        {selected.linkedTaskId ? "TASK LINKED" : "TO TASK"}
                      </button>
                      <button
                        className="action-btn tiny"
                        onClick={() => void archive(selected.id)}
                      >
                        <Archive size={12} /> ARCHIVE
                      </button>
                    </div>
                  </div>

                  {selected.escalationReason && (
                    <div className="vyom-escalation-callout">
                      <AlertTriangle size={13} />
                      <span>Escalation: {selected.escalationReason}</span>
                    </div>
                  )}

                  {selected.aiSummary && (
                    <div className="vyom-summary-box">
                      <div className="settings-group-label">AI Personal Assistant Summary</div>
                      <div className="personal-line">{selected.aiSummary}</div>
                    </div>
                  )}

                  <div className="vyom-msg-body">{selected.body}</div>

                  {selected.sentReply ? (
                    <div className="vyom-sent-box">
                      <div className="settings-group-label">
                        {selected.channel === "phone-call" ? "Authorized Call Response" : "Authorized Reply"} ·{" "}
                        {selected.sentAt ? new Date(selected.sentAt).toLocaleString() : ""}
                      </div>
                      <div className="personal-line">{selected.sentReply}</div>
                      <div className="vyom-btn-row" style={{ marginTop: 6 }}>
                        <button
                          className="action-btn tiny"
                          onClick={() => tts.speak(selected.sentReply ?? "", { voiceId: activeVoiceId })}
                        >
                          <Volume2 size={12} /> SPEAK SENT REPLY
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="vyom-reply-box">
                      <div className="settings-group-label">
                        {selected.aiDraftReply
                          ? "AI Draft Proposal (Review, Listen & Authorize)"
                          : selected.channel === "phone-call"
                            ? "Compose Call Response / Callback Message"
                            : "Compose Reply"}
                      </div>
                      <textarea
                        className="vyom-textarea"
                        rows={3}
                        placeholder="Write or refine reply before authorizing send…"
                        value={replyText}
                        onChange={(e) => setReplyText(e.target.value)}
                      />
                      <div className="vyom-btn-row end">
                        <button
                          className="action-btn tiny"
                          disabled={!replyText.trim()}
                          onClick={() => tts.speak(replyText, { voiceId: activeVoiceId })}
                          title={`Preview reply with AI Voice ${activeVoiceId}`}
                        >
                          <Volume2 size={12} /> SPEAK REPLY
                        </button>
                        {selected.aiDraftReply && (
                          <button
                            className="approval-deny"
                            onClick={() => void dismissDraft(selected.id)}
                          >
                            DISMISS DRAFT
                          </button>
                        )}
                        <button
                          className="approval-grant"
                          disabled={!replyText.trim()}
                          onClick={() => void authorizeSend(selected.id, replyText)}
                        >
                          <Send size={12} />{" "}
                          {selected.channel === "phone-call" ? "AUTHORIZE CALLBACK" : "AUTHORIZE & SEND"}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {tab === "receptionist" && (
        <div className="personal-col">
          <div className="settings-group-label">Escalation Queue ({escalatedCount})</div>
          {escalatedCount === 0 ? (
            <div className="personal-line dim">No escalated calls or messages awaiting review.</div>
          ) : (
            messages
              .filter((m) => m.folder === "escalated")
              .map((m) => (
                <div key={m.id} className="approval-row">
                  <div className="approval-head">
                    <span className="approval-reason">{m.escalationReason ?? "Escalated"}</span>
                    <span className="approval-agent">{m.senderName} · {channelBadge(m.channel)}</span>
                  </div>
                  <div className="approval-label">{m.subject}</div>
                  <div className="approval-actions">
                    <button
                      className="approval-deny"
                      onClick={() => void archive(m.id)}
                    >
                      ARCHIVE
                    </button>
                    <button
                      className="approval-grant"
                      onClick={() => {
                        selectMessage(m.id);
                        setTab("inbox");
                      }}
                    >
                      REVIEW IN INBOX
                    </button>
                  </div>
                </div>
              ))
          )}

          <div className="settings-group-label">AI Receptionist Policy (Calls &amp; Messages)</div>
          <div className="vyom-policy-grid">
            <label className="vyom-field">
              <span>Operating Mode</span>
              <select
                className="vyom-select"
                value={policy.mode}
                onChange={(e) => void savePolicy({ mode: e.target.value as ReceptionistMode })}
              >
                <option value="off">Off (Inbox Only)</option>
                <option value="triage-only">Triage Only (Classify &amp; Summarize)</option>
                <option value="auto-draft">Auto-Draft (Propose Call &amp; Message Replies)</option>
                <option value="strict-gate">Strict Gate (Human Review Everything)</option>
              </select>
            </label>

            <label className="vyom-field">
              <span>Reply Persona Tone</span>
              <select
                className="vyom-select"
                value={policy.personaTone}
                onChange={(e) => void savePolicy({ personaTone: e.target.value as PersonaTone })}
              >
                <option value="concise-executive">Concise Executive</option>
                <option value="warm-professional">Warm Professional</option>
                <option value="technical">Technical &amp; Direct</option>
              </select>
            </label>
          </div>

          <label className="settings-row">
            <span className="settings-label">Always escalate VIP contacts immediately</span>
            <input
              type="checkbox"
              checked={policy.vipAlwaysEscalate}
              onChange={(e) => void savePolicy({ vipAlwaysEscalate: e.target.checked })}
            />
          </label>
          <label className="settings-row">
            <span className="settings-label">Auto-archive confirmed spam</span>
            <input
              type="checkbox"
              checked={policy.autoArchiveSpam}
              onChange={(e) => void savePolicy({ autoArchiveSpam: e.target.checked })}
            />
          </label>
          <label className="settings-row">
            <span className="settings-label">Hold non-VIP / non-urgent messages during quiet hours ({policy.quietStartHour}:00–{policy.quietEndHour}:00)</span>
            <input
              type="checkbox"
              checked={policy.quietHoursEnabled}
              onChange={(e) => void savePolicy({ quietHoursEnabled: e.target.checked })}
            />
          </label>

          <div className="personal-input-row">
            <input
              className="personal-input"
              placeholder="Comma-separated escalation keywords"
              value={keywordsText}
              onChange={(e) => setKeywordsText(e.target.value)}
            />
            <button
              className="action-btn tiny"
              onClick={() =>
                void savePolicy({
                  escalationKeywords: keywordsText
                    .split(",")
                    .map((k) => k.trim())
                    .filter(Boolean),
                })
              }
            >
              <Check size={12} /> SAVE KEYWORDS
            </button>
          </div>
        </div>
      )}

      {tab === "contacts" && (
        <div className="personal-col">
          <div className="settings-group-label">
            <Users size={12} /> Contact &amp; Identity Directory
          </div>
          <form className="vyom-form-grid" onSubmit={(e) => void handleAddContact(e)}>
            <input
              className="personal-input"
              placeholder="Full name"
              value={cName}
              onChange={(e) => setCName(e.target.value)}
            />
            <input
              className="personal-input"
              placeholder="Phone, email or handle"
              value={cHandle}
              onChange={(e) => setCHandle(e.target.value)}
            />
            <select
              className="vyom-select"
              value={cChannel}
              onChange={(e) => setCChannel(e.target.value as CommChannel)}
            >
              <option value="phone-call">Phone Call</option>
              <option value="sms">SMS</option>
              <option value="whatsapp">WhatsApp</option>
              <option value="email">Email</option>
              <option value="chat">Chat</option>
              <option value="voice-note">Voice</option>
            </select>
            <select
              className="vyom-select"
              value={cTier}
              onChange={(e) => setCTier(e.target.value as ContactTier)}
            >
              <option value="vip">VIP</option>
              <option value="known">Known</option>
              <option value="unknown">Unknown</option>
              <option value="blocked">Blocked</option>
            </select>
            <input
              className="personal-input"
              placeholder="Organization (optional)"
              value={cOrg}
              onChange={(e) => setCOrg(e.target.value)}
            />
            <button type="submit" className="agent-run" disabled={!cName.trim() || !cHandle.trim()}>
              SAVE
            </button>
          </form>

          {contacts.length === 0 ? (
            <div className="personal-line dim">No contacts saved yet. VIP contacts automatically trigger escalation under policy.</div>
          ) : (
            contacts.map((c) => (
              <div key={c.id} className="personal-row">
                <span className="personal-row-title">
                  {c.name} <span className="dim">({c.handle})</span>
                </span>
                <span className="personal-row-meta dim">
                  {c.tier.toUpperCase()} · {channelBadge(c.channel)}{c.organization ? ` · ${c.organization}` : ""}
                </span>
                <button
                  className="action-btn tiny"
                  onClick={() => void deleteContact(c.id)}
                  title="Remove contact"
                >
                  <Trash2 size={11} />
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {tab === "history" && (
        <div className="personal-col">
          <div className="settings-group-label">
            <History size={12} /> Receptionist Decision &amp; Authorization Ledger
          </div>
          {events.length === 0 ? (
            <div className="personal-line dim">No receptionist activity recorded yet.</div>
          ) : (
            events.map((ev) => (
              <div key={ev.id} className="personal-row">
                <span className="personal-row-title">
                  {ev.senderName} — {ev.decision.toUpperCase()}
                </span>
                <span className="personal-row-meta dim">
                  {ev.rationale} · {ev.approvedByHuman ? "human-approved" : "policy"} ·{" "}
                  {new Date(ev.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                </span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
