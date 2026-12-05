/* VYOM Personal OS — calendar integration architecture. External calendars are
   accessed through a provider abstraction; no service credentials are ever
   hardcoded. The local provider is the default. Future providers (Google,
   Outlook, CalDAV) plug in here with their own authorization. */

import { audit } from "../security/audit-log";
import type { CalendarEvent, CalendarProvider } from "./types";
import { calendarStore, personalStore } from "./store";

const LOCAL_PROVIDER_ID = "local";

const EVENT_STORE = "data";

function eventKey(providerId: string): string {
  return `${providerId}:events`;
}

function localEvents(from: number, to: number): Promise<CalendarEvent[]> {
  return calendarStore.get<CalendarEvent[]>(EVENT_STORE, eventKey(LOCAL_PROVIDER_ID)).then((list) => {
    const all = list ?? [];
    return all.filter((e) => e.startAt < to && e.endAt > from);
  });
}

export const localCalendarProvider: CalendarProvider = {
  id: LOCAL_PROVIDER_ID,
  displayName: "Local Calendar",
  listEvents: localEvents,
};

const providers = new Map<string, CalendarProvider>([[LOCAL_PROVIDER_ID, localCalendarProvider]]);

/** Register a provider (user-authorized, keyed by provider id). */
export function registerCalendarProvider(provider: CalendarProvider): void {
  providers.set(provider.id, provider);
  audit("personal", "calendar:provider-registered", { ok: true, detail: provider.id });
}

export function listCalendarProviders(): CalendarProvider[] {
  return [...providers.values()];
}

export function calendarProvider(id: string): CalendarProvider | undefined {
  return providers.get(id);
}

/** Add an event to the local calendar (user or provider action, audited). */
export async function addLocalEvent(event: CalendarEvent): Promise<void> {
  const existing = (await calendarStore.get<CalendarEvent[]>(EVENT_STORE, eventKey(LOCAL_PROVIDER_ID))) ?? [];
  await calendarStore.put(
    EVENT_STORE,
    eventKey(LOCAL_PROVIDER_ID),
    [...existing, { ...event, source: LOCAL_PROVIDER_ID }]
  );
  audit("personal", "calendar:event-added", { ok: true, detail: event.title.slice(0, 60) });
}

export async function removeLocalEvent(id: string): Promise<void> {
  const existing = (await calendarStore.get<CalendarEvent[]>(EVENT_STORE, eventKey(LOCAL_PROVIDER_ID))) ?? [];
  await calendarStore.put(
    EVENT_STORE,
    eventKey(LOCAL_PROVIDER_ID),
    existing.filter((e) => e.id !== id)
  );
  audit("personal", "calendar:event-removed", { ok: true, detail: id });
}

/** Read the day's events through the user's configured provider. */
export async function listDayEvents(dayStart: number, dayEnd: number): Promise<CalendarEvent[]> {
  const prefs = await personalStore.getPreferences();
  const id = prefs.calendarProviderId ?? LOCAL_PROVIDER_ID;
  const provider = providers.get(id);
  if (!provider) return [];
  try {
    return await provider.listEvents(dayStart, dayEnd);
  } catch (err) {
    audit("personal", "calendar:provider-failed", { ok: false, detail: id });
    return [];
  }
}

/** Local caching of a provider's event list (never contains secrets). */
export async function cacheProviderEvents(providerId: string, events: CalendarEvent[]): Promise<void> {
  await calendarStore.put(EVENT_STORE, eventKey(providerId), events);
}