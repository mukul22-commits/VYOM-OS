import { create } from "zustand";
import { MODULES, MODULE_INDEX } from "@/modules/registry";
import type { WorkspaceLayout } from "@/core/layout/types";

export type CardState = "idle" | "hovered" | "selected" | "expanded" | "focused" | "dragging";

export interface CardRuntime {
  state: CardState;
}

const initialCardStates = (): Record<number, CardRuntime> =>
  Object.fromEntries(MODULES.map((_, i) => [i, { state: "idle" }]));

interface SceneState {
  rigAngle: number; // current visual angle (driven by spring)
  rigTarget: number; // resting target angle
  rigVelocity: number; // momentum impulse

  hoveredCard: number | null;
  selectedCard: number | null;
  expandedModule: string | null;
  focusedModule: string | null;
  draggedCard: number | null;
  dragNdc: { x: number; y: number } | null;

  cardStates: Record<number, CardRuntime>;

  setRigAngle: (a: number) => void;
  setRigVelocity: (v: number) => void;
  swipe: (delta: number, velocity: number) => void;
  snapRigTo: (a: number) => void;

  setHovered: (i: number | null) => void;
  selectCard: (i: number | null) => void;
  setDragged: (i: number | null) => void;
  setDragNdc: (ndc: { x: number; y: number } | null) => void;

  expandModule: (module: string, index: number) => void;
  expandModuleByIndex: (index: number) => void;
  focusModule: (module: string | null) => void;
  collapseModule: () => void;
  openModule: (index: number) => void;
  resetView: () => void;
  applyLayout: (layout: WorkspaceLayout) => void;

  setCardState: (i: number, state: CardState) => void;
}

export const useSceneStore = create<SceneState>((set, get) => ({
  rigAngle: 0,
  rigTarget: 0,
  rigVelocity: 0,

  hoveredCard: null,
  selectedCard: null,
  expandedModule: null,
  focusedModule: null,
  draggedCard: null,
  dragNdc: null,

  cardStates: initialCardStates(),

  setRigAngle: (rigAngle) => set({ rigAngle }),
  setRigVelocity: (rigVelocity) => set({ rigVelocity }),

  /** Swipe gesture: rotate the rig with momentum + overshoot decay. */
  swipe: (delta, velocity) =>
    set((s) => ({
      rigTarget: s.rigTarget + delta,
      rigVelocity: Math.max(-30, Math.min(30, velocity)),
    })),

  snapRigTo: (rigTarget) => set({ rigTarget, rigVelocity: 0 }),

  setHovered: (hoveredCard) => {
    const prev = get().hoveredCard;
    if (prev !== null && prev !== hoveredCard) get().setCardState(prev, "idle");
    if (hoveredCard !== null && hoveredCard !== prev) get().setCardState(hoveredCard, "hovered");
    set({ hoveredCard });
  },

  selectCard: (selectedCard) => {
    const prev = get().selectedCard;
    if (prev !== null && prev !== selectedCard) get().setCardState(prev, "idle");
    if (selectedCard !== null && selectedCard !== prev) get().setCardState(selectedCard, "selected");
    set({ selectedCard });
  },

  setDragged: (draggedCard) => set({ draggedCard }),

  setDragNdc: (dragNdc) => set({ dragNdc }),

  expandModule: (module, index) => {
    get().setCardState(index, "expanded");
    set({ expandedModule: module, selectedCard: index });
  },

  expandModuleByIndex: (index) => {
    const module = MODULES[index]?.id;
    if (module) get().expandModule(module, index);
  },

  focusModule: (focusedModule) => {
    if (focusedModule === null) {
      const expanded = get().expandedModule;
      if (expanded) {
        const idx = MODULE_INDEX.get(expanded);
        if (idx !== undefined) get().setCardState(idx, "expanded");
      }
    }
    set({ focusedModule });
  },

  collapseModule: () => {
    const expanded = get().expandedModule;
    if (expanded) {
      const idx = MODULE_INDEX.get(expanded);
      if (idx !== undefined) get().setCardState(idx, "idle");
    }
    set({ expandedModule: null, focusedModule: null });
  },

  /** Launch a module: expand it and bring it into focus. */
  openModule: (index) => {
    const module = MODULES[index]?.id;
    if (!module) return;
    get().expandModule(module, index);
    set({ focusedModule: module });
  },

  resetView: () => {
    const expanded = get().expandedModule;
    if (expanded) {
      const idx = MODULE_INDEX.get(expanded);
      if (idx !== undefined) get().setCardState(idx, "idle");
    }
    set({
      rigTarget: 0,
      rigVelocity: 0,
      hoveredCard: null,
      selectedCard: null,
      expandedModule: null,
      focusedModule: null,
      draggedCard: null,
      dragNdc: null,
      cardStates: initialCardStates(),
    });
  },

  applyLayout: (layout) => {
    const cardStates = initialCardStates();
    if (layout.selectedCard !== null) {
      cardStates[layout.selectedCard] = { state: "selected" };
    }
    if (layout.expandedModule) {
      const idx = MODULE_INDEX.get(layout.expandedModule);
      if (idx !== undefined) cardStates[idx] = { state: "expanded" };
    }
    set({
      rigTarget: layout.rigTarget,
      rigVelocity: 0,
      selectedCard: layout.selectedCard,
      expandedModule: layout.expandedModule,
      focusedModule: layout.focusedModule,
      draggedCard: null,
      dragNdc: null,
      cardStates,
    });
  },

  setCardState: (i, state) =>
    set((s) => ({ cardStates: { ...s.cardStates, [i]: { state } } })),
}));
