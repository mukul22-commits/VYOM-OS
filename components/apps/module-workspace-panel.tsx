"use client";

/* Interactive Module App Workspace — renders rich controls and live status for
   glass card apps (Calendar, Stocks, Weather, Music, News, Instagram, Sports)
   alongside their clear purpose/work description and AI Assistant integration. */

import { useEffect, useState } from "react";
import {
  Activity,
  Bot,
  CalendarDays,
  Camera,
  CloudSun,
  Home,
  Music,
  Newspaper,
  Plus,
  TrendingUp,
  Volume2,
  X,
} from "lucide-react";
import { moduleById } from "@/modules/registry";
import { useShellStore } from "@/stores/shell";
import { usePersonalStore } from "@/stores/personal";
import { useAiStore } from "@/stores/ai";
import {
  addCalendarItemFromApp,
  addWorkNoteFromApp,
  addWorkReminderFromApp,
  addWorkTaskFromApp,
  buildUnifiedAppContext,
  readAppWorkspaceState,
  writeAppWorkspaceState,
  type AppTicker,
} from "@/core/personal/bridge";
import { audio } from "@/core/audio/synth";
import { tts } from "@/core/voice/tts";

export function ModuleWorkspacePanel() {
  const moduleId = useShellStore((s) => s.activeAppModuleId);
  const closePanel = useShellStore((s) => s.closePanel);
  const openPanel = useShellStore((s) => s.openPanel);
  const config = moduleId ? moduleById(moduleId) : undefined;

  const tasks = usePersonalStore((s) => s.tasks);
  const refreshPersonal = usePersonalStore((s) => s.refresh);
  const [calTitle, setCalTitle] = useState("");
  const [calDue, setCalDue] = useState("today");

  const [tickers, setTickers] = useState<AppTicker[]>(() => readAppWorkspaceState().tickers);
  const [newTicker, setNewTicker] = useState("");
  const [city, setCity] = useState(() => readAppWorkspaceState().weatherCity);
  const [newsTopic, setNewsTopic] = useState(() => readAppWorkspaceState().newsTopic);
  const [sportsTeam, setSportsTeam] = useState(() => readAppWorkspaceState().sportsTeam);
  const [playingPad, setPlayingPad] = useState(false);
  const [syncMsg, setSyncMsg] = useState<string | null>(null);

  useEffect(() => {
    setSyncMsg(null);
    if (moduleId === "calendar") {
      void refreshPersonal();
    }
  }, [moduleId, refreshPersonal]);

  if (!config) return null;

  const askAssistant = (prompt: string) => {
    openPanel("assistant");
    void useAiStore.getState().sendPrompt(prompt, {
      module: config.id,
      sandboxedContext: buildUnifiedAppContext(),
    });
  };

  const notifySynced = (label: string) => {
    setSyncMsg(`Saved to Personal Work: ${label}`);
  };

  const saveQuickWork = async (kind: "task" | "note" | "reminder", title: string, detail: string) => {
    if (kind === "task") {
      await addWorkTaskFromApp(config.id, title, { detail, dueText: "today" });
    } else if (kind === "note") {
      await addWorkNoteFromApp(config.id, title, detail, [config.category]);
    } else {
      await addWorkReminderFromApp(config.id, title, 60);
    }
    notifySynced(title);
  };

  const renderIcon = () => {
    switch (config.id) {
      case "calendar":
        return <CalendarDays size={16} />;
      case "stocks":
        return <TrendingUp size={16} />;
      case "weather":
        return <CloudSun size={16} />;
      case "music":
        return <Music size={16} />;
      case "news":
        return <Newspaper size={16} />;
      case "instagram":
        return <Camera size={16} />;
      default:
        return <Activity size={16} />;
    }
  };

  return (
    <div
      className="modal settings-modal vyom-wide-modal"
      onClick={(e) => e.stopPropagation()}
      role="dialog"
      aria-label={`${config.name} workspace`}
    >
      <div className="modal-title">
        {renderIcon()}
        <span>{config.name.toUpperCase()}</span>
        <span className="vyom-meta-inline">{config.category} · {config.tagline}</span>
        <button type="button" className="modal-close" onClick={closePanel} aria-label="Close">
          <X size={14} />
        </button>
      </div>

      <div className="personal-card">
        <div className="personal-card-title">Connected Personal Work Role</div>
        <div className="personal-line">{config.work}</div>
        <div className="personal-line dim">
          Security: {config.securityNote} · Scope: {config.scope}
        </div>
      </div>

      {config.id === "calendar" && (
        <div className="personal-col">
          <div className="settings-group-label">Today&apos;s Agenda &amp; Synced Tasks</div>
          <div className="personal-input-row">
            <input
              className="personal-input"
              placeholder="Add meeting, event, or deadline…"
              value={calTitle}
              onChange={(e) => setCalTitle(e.target.value)}
            />
            <input
              className="personal-input short"
              placeholder="When (today / tomorrow)"
              value={calDue}
              onChange={(e) => setCalDue(e.target.value)}
            />
            <button
              type="button"
              className="action-btn tiny selected"
              disabled={!calTitle.trim()}
              onClick={async () => {
                const title = calTitle.trim();
                await addCalendarItemFromApp(title, calDue);
                setCalTitle("");
                notifySynced(title);
              }}
            >
              <Plus size={12} /> SCHEDULE
            </button>
          </div>
          {tasks.slice(0, 6).map((t) => (
            <div key={t.id} className="personal-row">
              <span className="personal-row-title">{t.title}</span>
              <span className="personal-row-meta dim">
                {t.dueAt ? new Date(t.dueAt).toLocaleDateString() : "unscheduled"} · {t.status}
              </span>
            </div>
          ))}
          {tasks.length === 0 && <div className="personal-line dim">No scheduled events yet — add one above or open Personal Work.</div>}
        </div>
      )}

      {config.id === "stocks" && (
        <div className="personal-col">
          <div className="settings-group-label">Watchlist (Persisted Locally — Live Quotes Not Connected)</div>
          <div className="personal-line dim">
            No live market data provider is configured. Symbols are saved locally for quick AI &amp; task workflows.
          </div>
          <div className="personal-input-row">
            <input
              className="personal-input"
              placeholder="Add ticker symbol (e.g. AMD)"
              value={newTicker}
              onChange={(e) => setNewTicker(e.target.value.toUpperCase())}
            />
            <button
              type="button"
              className="action-btn tiny selected"
              disabled={!newTicker.trim()}
              onClick={() => {
                const sym = newTicker.trim().slice(0, 8);
                if (sym && !tickers.some((t) => t.symbol === sym)) {
                  const next = [...tickers, { symbol: sym, price: null, change: null }];
                  setTickers(next);
                  writeAppWorkspaceState({ tickers: next });
                }
                setNewTicker("");
              }}
            >
              <Plus size={12} /> WATCH
            </button>
          </div>
          {tickers.map((t) => (
            <div key={t.symbol} className="personal-row">
              <span className="personal-row-title">{t.symbol}</span>
              <span className="personal-row-meta dim">
                {typeof t.price === "number" ? `$${t.price.toFixed(2)}` : "Quote unavailable"}
              </span>
              <button
                type="button"
                className="action-btn tiny"
                onClick={() =>
                  void saveQuickWork(
                    "task",
                    `Review ${t.symbol} position`,
                    `Watchlist check for ${t.symbol}`
                  )
                }
              >
                + TASK
              </button>
              <button
                type="button"
                className="action-btn tiny"
                aria-label={`Remove ${t.symbol} from watchlist`}
                onClick={() => {
                  const next = tickers.filter((item) => item.symbol !== t.symbol);
                  setTickers(next);
                  writeAppWorkspaceState({ tickers: next });
                }}
              >
                <X size={11} />
              </button>
            </div>
          ))}
          {tickers.length === 0 && (
            <div className="personal-line dim">No watched symbols yet — add one above.</div>
          )}
        </div>
      )}

      {config.id === "weather" && (
        <div className="personal-col">
          <div className="settings-group-label">Saved Location &amp; Trip Prep (Live Feed Not Connected)</div>
          <div className="personal-input-row">
            <input
              className="personal-input"
              value={city}
              onChange={(e) => {
                setCity(e.target.value);
                writeAppWorkspaceState({ weatherCity: e.target.value });
              }}
              placeholder="City name"
            />
            <button
              type="button"
              className="action-btn tiny"
              onClick={() =>
                void saveQuickWork(
                  "reminder",
                  `Check ${city || "local"} forecast before heading out`,
                  `Weather check saved from Weather app`
                )
              }
            >
              + REMINDER
            </button>
          </div>
          <div className="personal-card">
            <div className="personal-card-title">{city || "No location set"} · Weather API Not Connected</div>
            <div className="personal-line dim">
              Configure a live weather provider to display real temperature, wind, and UV forecasts. Saved locations still sync to reminders and AI context.
            </div>
          </div>
        </div>
      )}

      {config.id === "music" && (
        <div className="personal-col">
          <div className="settings-group-label">Spatial Audio &amp; Focus Deck</div>
          <div className="vyom-btn-row">
            <button
              type="button"
              className={`action-btn ${playingPad ? "selected" : ""}`}
              onClick={() => {
                audio.unlock();
                if (playingPad) {
                  audio.setDuck(1);
                  setPlayingPad(false);
                } else {
                  audio.setDuck(0);
                  audio.startPad();
                  audio.readyChime();
                  setPlayingPad(true);
                }
              }}
            >
              {playingPad ? "MUTE AMBIENT PAD" : "PLAY AMBIENT PAD"}
            </button>
            <button
              type="button"
              className="action-btn"
              onClick={() => tts.speak("VYOM spatial audio deck calibrated and ready.")}
            >
              <Volume2 size={13} /> TEST AI VOICE
            </button>
            <button
              type="button"
              className="action-btn"
              onClick={() =>
                void saveQuickWork(
                  "task",
                  "Deep focus block (45 min) with VYOM spatial audio",
                  "Focus session queued from Music app"
                )
              }
            >
              + FOCUS TASK
            </button>
          </div>
        </div>
      )}

      {config.id === "news" && (
        <div className="personal-col">
          <div className="settings-group-label">Briefing Topics (Live Feed Not Connected)</div>
          <div className="personal-input-row">
            <input
              className="personal-input"
              value={newsTopic}
              onChange={(e) => {
                setNewsTopic(e.target.value);
                writeAppWorkspaceState({ newsTopic: e.target.value });
              }}
              placeholder="Track a news briefing topic…"
            />
            <button
              type="button"
              className="action-btn tiny"
              onClick={() =>
                void saveQuickWork(
                  "note",
                  `News Brief: ${newsTopic}`,
                  `Tracked briefing topic in VYOM News: ${newsTopic}. All external sources are prompt-injection fenced.`
                )
              }
            >
              + SAVE NOTE
            </button>
          </div>
          <div className="personal-card">
            <div className="personal-card-title">{newsTopic || "No topic selected"} · Feed Provider Not Configured</div>
            <div className="personal-line dim">No external news RSS/API feed is connected yet. Saved topics pass into Personal Work notes and prompt-injection-fenced AI context.</div>
          </div>
        </div>
      )}

      {config.id === "instagram" && (
        <div className="personal-col">
          <div className="settings-group-label">Creator Workflow (Instagram API Not Connected)</div>
          <div className="personal-row">
            <span className="personal-row-title">Instagram Account &amp; Metrics</span>
            <span className="personal-row-meta dim">Not connected (OAuth required)</span>
          </div>
          <div className="personal-row">
            <span className="personal-row-title">DM Draft Triage</span>
            <span className="personal-row-meta dim">Manual / local Comms queue</span>
          </div>
          <div className="vyom-btn-row">
            <button type="button" className="action-btn tiny" onClick={() => openPanel("comms")}>
              OPEN COMMS
            </button>
            <button
              type="button"
              className="action-btn tiny"
              onClick={() =>
                void saveQuickWork(
                  "task",
                  "Publish next creator reel & reply to priority DMs",
                  "Creator workflow task added from Instagram card"
                )
              }
            >
              + CREATOR TASK
            </button>
          </div>
        </div>
      )}

      {config.id === "sports" && (
        <div className="personal-col">
          <div className="settings-group-label">Followed Teams &amp; Reminders (Live Scores Not Connected)</div>
          <div className="personal-input-row">
            <input
              className="personal-input"
              value={sportsTeam}
              onChange={(e) => {
                setSportsTeam(e.target.value);
                writeAppWorkspaceState({ sportsTeam: e.target.value });
              }}
              placeholder="Followed team or league…"
            />
            <button
              type="button"
              className="action-btn tiny"
              disabled={!sportsTeam.trim()}
              onClick={() =>
                void saveQuickWork(
                  "reminder",
                  `Matchday alert: ${sportsTeam.trim()}`,
                  "Saved from Sports glass card"
                )
              }
            >
              + MATCH REMINDER
            </button>
          </div>
          <div className="personal-line dim">
            No live scores/standings feed is connected yet. Save your followed team to create matchday reminders.
          </div>
        </div>
      )}

      {syncMsg && <div className="personal-line ok">{syncMsg}</div>}

      <div className="vyom-btn-row end">
        <button type="button" className="action-btn" onClick={() => openPanel("personal")}>
          <Home size={13} /> PERSONAL WORK
        </button>
        <button
          type="button"
          className="action-btn selected"
          onClick={() => askAssistant(`Help me organize my personal work for ${config.name} (${config.work}) using my tasks, calendar, and messages.`)}
        >
          <Bot size={13} /> ASK AI ASSISTANT
        </button>
        <button type="button" className="glass-btn" onClick={closePanel}>
          CLOSE
        </button>
      </div>
    </div>
  );
}
