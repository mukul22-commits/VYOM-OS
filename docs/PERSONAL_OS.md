# VYOM Personal OS

Daily-life layer of VYOM (`core/personal/**`, `modules/personal/`). Personal
data lives in the browser (IndexedDB), is never transmitted, and is encrypted
at rest when the vault is unlocked.

## Principles

- **Local-first.** All personal data is stored in IndexedDB stores
  (`vyom-personal`, `vyom-calendar`). Export (`exportAll`) is an explicit user
  action.
- **Encryption at rest.** Sensitive fields (note content, task detail) are
  encrypted with the vault cipher (AES-256-GCM) whenever the vault is
  unlocked; records are marked `encrypted` and store no plaintext.
- **Destructive actions need confirmation.** Deletes and cancels are never
  executed implicitly; the UI requires an explicit confirm click, and voice
  never performs destructive intents (returns `needs-confirmation`).
- **AI is optional and read-only.** Document operations (summarize/extract/
  keywords) route through the AI Core with sandboxed context; with no
  provider configured they degrade to deterministic local extractive
  fallbacks. Documents are never modified.

## Domains (`core/personal`)

| Domain | Responsibilities |
| --- | --- |
| `store.ts` | Encrypted persistence, audit, `exportAll`, `clearAll` |
| `tasks.ts` | CRUD, due-date semantics (`isOverdue`, `isDueOn`, `dayWindow`, `parseDueText`) |
| `reminders.ts` | Fire-once reminders |
| `notes.ts` | Tagged notes with search |
| `calendar.ts` | Provider abstraction; `localCalendarProvider`; no hardcoded credentials |
| `projects.ts` | Progress tracking, task linking |
| `briefing.ts` | Daily briefing builder + formatter |
| `analytics.ts` | Completion rate, streaks |
| `quick-actions.ts` | Frequently used actions |
| `files.ts` | Sandboxed file search via the agents file API |
| `document.ts` | AI document ops with local fallback |
| `voice.ts` | "Hey VYOM" personal intents (briefing, create-task, find-file, open-workspace) |

## Permission model

All personal operations are scoped to `Scope "personal"` (see
`core/security/permissions.ts`). The voice bridge gates every intent: file
searches run through the sandboxed file API, workspace opens go through the
shell, and any destructive phrasing is returned as `needs-confirmation`
without executing.

## UI

`modules/personal/personal-panel.tsx` — Today / Tasks / Reminders / Notes /
Projects / Files / Progress tabs. Every deletion uses a two-click confirm
pattern. The HUD opens it via the shell panel `personal`.

## Tests

`tests/personal.test.ts` covers store encryption/export, task and reminder
semantics, briefing text, and the voice gate (including the destructive-intent
block).