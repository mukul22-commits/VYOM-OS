/* Settings store — loads preferences from IndexedDB, applies them to the
   session store (quality, motion, environment), and persists dashboard
   visibility checkboxes on change. */

import { create } from "zustand";
import {
  DASHBOARD_GROUPS,
  DEFAULT_DASHBOARD_VISIBILITY,
  DEFAULT_SETTINGS,
  readSettings,
  writeSettings,
  type DashboardFlag,
  type DashboardVisibility,
  type VyomSettings,
} from "@/core/settings/settings";
import { useSessionStore } from "@/stores/session";

interface SettingsState extends VyomSettings {
  hydrated: boolean;
  setQuality: (q: VyomSettings["quality"]) => void;
  setMotionEnabled: (v: boolean) => void;
  setNotificationsEnabled: (v: boolean) => void;
  setAutosaveWorkspace: (v: boolean) => void;
  setGeolocationEnabled: (v: boolean) => void;
  setEnvironment: (e: VyomSettings["environment"]) => void;
  setDashboardFlag: (key: DashboardFlag, value: boolean) => void;
  setDashboardGroup: (groupId: string, value: boolean) => void;
  resetDashboardMinimal: () => void;
}

export const useSettingsStore = create<SettingsState>((set, get) => ({
  ...DEFAULT_SETTINGS,
  hydrated: false,

  setQuality: (quality) => {
    set({ quality });
    useSessionStore.getState().setQuality(quality);
    void writeSettings(persisted(get()));
  },

  setMotionEnabled: (motionEnabled) => {
    set({ motionEnabled });
    useSessionStore.getState().setMotionEnabled(motionEnabled);
    void writeSettings(persisted(get()));
  },

  setNotificationsEnabled: (notificationsEnabled) => {
    set({ notificationsEnabled });
    void writeSettings(persisted(get()));
  },

  setAutosaveWorkspace: (autosaveWorkspace) => {
    set({ autosaveWorkspace });
    void writeSettings(persisted(get()));
  },

  setGeolocationEnabled: (geolocationEnabled) => {
    set({ geolocationEnabled });
    void writeSettings(persisted(get()));
  },

  setEnvironment: (environment) => {
    set({ environment });
    useSessionStore.getState().setEnvironment(environment);
    void writeSettings(persisted(get()));
  },

  setDashboardFlag: (key, value) => {
    const dashboard: DashboardVisibility = {
      ...get().dashboard,
      [key]: value,
    };
    set({ dashboard });
    void writeSettings(persisted(get()));
  },

  setDashboardGroup: (groupId, value) => {
    const group = DASHBOARD_GROUPS.find((g) => g.id === groupId);
    if (!group) return;
    const dashboard: DashboardVisibility = { ...get().dashboard };
    for (const item of group.items) {
      dashboard[item.key] = value;
    }
    set({ dashboard });
    void writeSettings(persisted(get()));
  },

  resetDashboardMinimal: () => {
    set({ dashboard: { ...DEFAULT_DASHBOARD_VISIBILITY } });
    void writeSettings(persisted(get()));
  },
}));

/** Strip actions/hydration flag — IndexedDB structured clone rejects functions. */
function persisted(s: SettingsState): VyomSettings {
  return {
    quality: s.quality,
    motionEnabled: s.motionEnabled,
    notificationsEnabled: s.notificationsEnabled,
    autosaveWorkspace: s.autosaveWorkspace,
    geolocationEnabled: s.geolocationEnabled,
    environment: s.environment,
    dashboard: s.dashboard,
  };
}

export async function hydrateSettings(): Promise<void> {
  const settings = await readSettings();
  useSettingsStore.setState({
    ...settings,
    hydrated: true,
  });
  const session = useSessionStore.getState();
  session.setQuality(settings.quality);
  session.setMotionEnabled(settings.motionEnabled);
  session.setEnvironment(settings.environment);
}