"use client";

/* VYOM Personal OS panel — the daily command surface.
   Tabs: Today (briefing + quick actions), Tasks, Reminders, Notes, Projects,
   Files, Progress. All mutations run through personalOS and are audited;
   destructive actions require an explicit confirm click. */

import { useEffect, useState } from "react";
import { usePersonalStore } from "@/stores/personal";
import { personalOS } from "@/core/personal";
import { audit } from "@/core/security/audit-log";
import { useShellStore } from "@/stores/shell";
import { useCommsStore } from "@/stores/comms";
import { useAgentOSStore } from "@/core/agents/store";
import { useMemoryStore } from "@/stores/memory";
import { useAiStore } from "@/stores/ai";
import { buildUnifiedAppContext } from "@/core/personal/bridge";
import { listRepositories } from "@/core/developer/repository";
import type { Task } from "@/core/personal/types";

type Tab = "today" | "tasks" | "reminders" | "notes" | "projects" | "files" | "progress";

const TABS: { id: Tab; label: string }[] = [
  { id: "today", label: "TODAY" },
  { id: "tasks", label: "TASKS" },
  { id: "reminders", label: "REMINDERS" },
  { id: "notes", label: "NOTES" },
  { id: "projects", label: "PROJECTS" },
  { id: "files", label: "FILES" },
  { id: "progress", label: "PROGRESS" },
];

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <div className="settings-group-label">{children}</div>;
}

function TodayTab({ onSwitchTab }: { onSwitchTab: (tab: Tab) => void }) {
  const briefing = usePersonalStore((s) => s.briefing);
  const stats = usePersonalStore((s) => s.stats);
  const quick = usePersonalStore((s) => s.refresh);
  const openPanel = useShellStore((s) => s.openPanel);
  const openModuleApp = useShellStore((s) => s.openModuleApp);
  const commsMessages = useCommsStore((s) => s.messages);
  const unreadComms = commsMessages.filter((m) => m.status === "unread" || m.status === "draft-ready").length;
  const escalatedComms = commsMessages.filter((m) => m.folder === "escalated").length;
  const agentSessions = useAgentOSStore((s) => Object.keys(s.sessions).length);
  const agentApprovals = useAgentOSStore((s) => s.approvals.length);
  const memoryCount = useMemoryStore((s) => s.entries.length);
  const repoCount = listRepositories().length;

  return (
    <div className="personal-col">
      <SectionLabel>Daily briefing</SectionLabel>
      {briefing ? (
        <div className="personal-card">
          <div className="personal-card-title">{briefing.greeting}</div>
          <div className="personal-line">
            {briefing.dueToday.length > 0
              ? `${briefing.dueToday.length} task(s) due today — ${briefing.dueToday.map((t) => t.title).join(", ")}`
              : "No tasks due today."}
          </div>
          {briefing.overdue.length > 0 && (
            <div className="personal-line err">
              {briefing.overdue.length} overdue: {briefing.overdue.slice(0, 4).map((t) => t.title).join(", ")}
            </div>
          )}
          {briefing.reminders.length > 0 && (
            <div className="personal-line">
              Reminders: {briefing.reminders.map((r) => r.label).join(", ")}
            </div>
          )}
          {briefing.events.length > 0 && (
            <div className="personal-line">Calendar: {briefing.events.map((e) => e.title).join(", ")}</div>
          )}
          {stats && (
            <div className="personal-line dim">
              {stats.completedToday} done today · {stats.streakDays}-day streak · {stats.openCount} open
            </div>
          )}
        </div>
      ) : (
        <button type="button" className="action-btn" onClick={() => void quick()}>
          LOAD DAY
        </button>
      )}

      <SectionLabel>Connected Apps &amp; Calls</SectionLabel>
      <div className="personal-card">
        <div className="personal-line">
          Comms: <strong>{unreadComms}</strong> inbox · <strong>{escalatedComms}</strong> escalated · Agents: <strong>{agentSessions}</strong> active ({agentApprovals} approvals) · Code repos: <strong>{repoCount}</strong> · Memory: <strong>{memoryCount}</strong>
        </div>
        <div className="personal-qa-row" style={{ marginTop: 8 }}>
          <button type="button" className="action-btn tiny" onClick={() => openPanel("comms")}>
            COMMS
          </button>
          <button type="button" className="action-btn tiny" onClick={() => openModuleApp("calendar")}>
            CALENDAR
          </button>
          <button type="button" className="action-btn tiny" onClick={() => openPanel("agents")}>
            AGENTS
          </button>
          <button type="button" className="action-btn tiny" onClick={() => openPanel("developer")}>
            DEV
          </button>
          <button type="button" className="action-btn tiny" onClick={() => openPanel("phone")}>
            PHONE ACCESS
          </button>
          <button
            type="button"
            className="action-btn tiny selected"
            onClick={() => {
              openPanel("assistant");
              void useAiStore
                .getState()
                .sendPrompt("Give me an integrated daily personal work briefing across all my apps, tasks, calls, and agents.", {
                  sandboxedContext: buildUnifiedAppContext(),
                });
            }}
          >
            ASK AI BRIEFING
          </button>
        </div>
      </div>

      <SectionLabel>Quick actions</SectionLabel>
      <div className="personal-qa-row">
        <button
          type="button"
          className="action-btn"
          onClick={() => {
            void quick();
            audit("personal", "qa:today", { ok: true });
          }}
        >
          TODAY
        </button>
        <button
          type="button"
          className="action-btn"
          onClick={() => {
            audit("personal", "qa:new-task", { ok: true });
            onSwitchTab("tasks");
          }}
        >
          + TASK
        </button>
        <button
          type="button"
          className="action-btn"
          onClick={() => {
            audit("personal", "qa:new-note", { ok: true });
            onSwitchTab("notes");
          }}
        >
          + NOTE
        </button>
      </div>
    </div>
  );
}

function TasksTab() {
  const tasks = usePersonalStore((s) => s.tasks);
  const createTask = usePersonalStore((s) => s.createTask);
  const completeTask = usePersonalStore((s) => s.completeTask);
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");

  return (
    <div className="personal-col">
      <div className="personal-input-row">
        <input
          className="personal-input"
          placeholder="task title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <input
          className="personal-input short"
          placeholder="due (today / tomorrow / in 2 hours)"
          value={due}
          onChange={(e) => setDue(e.target.value)}
        />
        <button
          className="action-btn"
          disabled={!title.trim()}
          onClick={() => {
            void createTask(title, due);
            setTitle("");
            setDue("");
          }}
        >
          ADD
        </button>
      </div>
      {tasks
        .filter((t) => t.status !== "cancelled")
        .sort((a, b) => (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity))
        .map((t: Task) => (
          <div key={t.id} className={`personal-row ${t.status === "done" ? "done" : ""}`}>
            <button className="action-btn tiny" onClick={() => void completeTask(t.id)} disabled={t.status === "done"}>
              {t.status === "done" ? "DONE" : "OK"}
            </button>
            <span className="personal-row-title">{t.title}</span>
            <span className="personal-row-meta dim">
              {t.dueAt ? new Date(t.dueAt).toLocaleString([], { month: "short", day: "numeric" }) : "—"}
            </span>
          </div>
        ))}
    </div>
  );
}

function RemindersTab() {
  const reminders = usePersonalStore((s) => s.reminders);
  const createReminder = usePersonalStore((s) => s.createReminder);
  const [label, setLabel] = useState("");
  const [when, setWhen] = useState("");

  return (
    <div className="personal-col">
      <div className="personal-input-row">
        <input
          className="personal-input"
          placeholder="reminder label"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        />
        <input
          className="personal-input short"
          placeholder="minutes from now (e.g. 30)"
          value={when}
          onChange={(e) => setWhen(e.target.value)}
        />
        <button
          className="action-btn"
          disabled={!label.trim() || !Number.isFinite(Number(when))}
          onClick={() => {
            void createReminder(label, Date.now() + Number(when) * 60_000);
            setLabel("");
            setWhen("");
          }}
        >
          ADD
        </button>
      </div>
      {reminders.map((r) => (
        <div key={r.id} className={`personal-row ${r.fired ? "done" : ""}`}>
          <span className="personal-row-title">{r.label}</span>
          <span className="personal-row-meta dim">{new Date(r.at).toLocaleString()}</span>
        </div>
      ))}
    </div>
  );
}

function NotesTab() {
  const notes = usePersonalStore((s) => s.notes);
  const createNote = usePersonalStore((s) => s.createNote);
  const deleteNote = usePersonalStore((s) => s.deleteNote);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [confirmId, setConfirmId] = useState<string | null>(null);

  return (
    <div className="personal-col">
      <div className="personal-input-row">
        <input
          className="personal-input"
          placeholder="note title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <input
          className="personal-input"
          placeholder="note content"
          value={body}
          onChange={(e) => setBody(e.target.value)}
        />
        <button
          className="action-btn"
          disabled={!body.trim()}
          onClick={() => {
            void createNote(title, body);
            setTitle("");
            setBody("");
          }}
        >
          ADD
        </button>
      </div>
      {notes.map((n) => (
        <div key={n.id} className="personal-row">
          <span className="personal-row-title">{n.title}</span>
          <span className="personal-row-meta dim">
            {n.encrypted ? "encrypted" : "local"} · {n.tags.join(" ")}
          </span>
          {confirmId === n.id ? (
            <>
              <button className="approval-deny" onClick={() => setConfirmId(null)}>
                KEEP
              </button>
              <button
                className="approval-grant"
                onClick={() => {
                  void deleteNote(n.id);
                  setConfirmId(null);
                }}
              >
                DELETE
              </button>
            </>
          ) : (
            <button className="approval-deny" onClick={() => setConfirmId(n.id)}>
              DELETE?
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

function ProjectsTab() {
  const projects = usePersonalStore((s) => s.projects);
  const refresh = usePersonalStore((s) => s.refresh);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");

  return (
    <div className="personal-col">
      <div className="personal-input-row">
        <input
          className="personal-input"
          placeholder="new project name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <input
          className="personal-input"
          placeholder="goal / description"
          value={desc}
          onChange={(e) => setDesc(e.target.value)}
        />
        <button
          type="button"
          className="action-btn"
          disabled={!name.trim()}
          onClick={async () => {
            await personalOS.projects.create({ name: name.trim(), description: desc.trim() });
            await refresh();
            setName("");
            setDesc("");
          }}
        >
          ADD
        </button>
      </div>
      {projects.length === 0 && <div className="personal-line dim">No projects yet — create one above.</div>}
      {projects.map((p) => (
        <div key={p.id} className="personal-card">
          <div className="personal-card-title">
            {p.name} <span className="personal-row-meta dim">{p.status}</span>
          </div>
          {p.description && <div className="personal-line dim">{p.description}</div>}
          <div className="personal-line dim">{p.taskIds.length} linked task(s)</div>
        </div>
      ))}
    </div>
  );
}

function FilesTab() {
  const files = usePersonalStore((s) => s.files);
  const refreshFiles = usePersonalStore((s) => s.refreshFiles);
  useEffect(() => {
    void refreshFiles();
  }, [refreshFiles]);
  return (
    <div className="personal-col">
      <SectionLabel>Sandboxed file store (read-only)</SectionLabel>
      {files.length === 0 && <div className="personal-line dim">Empty or service offline.</div>}
      {files.map((f, i) => (
        <div key={i} className="personal-row">
          <span className={`personal-row-title ${f.isDir ? "dim" : ""}`}>
            [{f.isDir ? "DIR" : "FILE"}] {f.name}
          </span>
        </div>
      ))}
    </div>
  );
}

function ProgressTab() {
  const stats = usePersonalStore((s) => s.stats);
  return (
    <div className="personal-col">
      {stats ? (
        <div className="personal-card">
          <div className="personal-card-title">Productivity analytics</div>
          <div className="personal-line">Completed today: {stats.completedToday}</div>
          <div className="personal-line">Completed last 7 days: {stats.completed7d}</div>
          <div className="personal-line">
            Completion rate: {Math.round(stats.completionRate * 100)}%
          </div>
          <div className="personal-line">Streak: {stats.streakDays} day(s)</div>
          <div className="personal-line">Open tasks: {stats.openCount} · Overdue: {stats.overdueCount}</div>
          {stats.topProjects.length > 0 && (
            <div className="personal-line dim">
              Top projects: {stats.topProjects.map((p) => `${p.projectId.slice(0, 12)} (${p.done})`).join(", ")}
            </div>
          )}
        </div>
      ) : (
        <div className="personal-line dim">Analytics are local and never transmitted.</div>
      )}
    </div>
  );
}

export function PersonalPanel() {
  const [tab, setTab] = useState<Tab>("today");
  const refresh = usePersonalStore((s) => s.refresh);
  const closePanel = useShellStore((s) => s.closePanel);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return (
    <div className="agents-section personal-panel">
      <div className="settings-group-label">Personal OS</div>
      <div className="personal-tabs" role="tablist" aria-label="Personal OS sections">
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
          </button>
        ))}
      </div>
      {tab === "today" && <TodayTab onSwitchTab={setTab} />}
      {tab === "tasks" && <TasksTab />}
      {tab === "reminders" && <RemindersTab />}
      {tab === "notes" && <NotesTab />}
      {tab === "projects" && <ProjectsTab />}
      {tab === "files" && <FilesTab />}
      {tab === "progress" && <ProgressTab />}
      <button type="button" className="action-btn tiny" onClick={closePanel} title="Close">
        CLOSE
      </button>
    </div>
  );
}