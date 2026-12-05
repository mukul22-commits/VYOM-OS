"use client";

/* useGestureDispatcher — subscribes to the gesture store and maps recognized
   gestures to validated commands (Section 2.5/2.10). Recognizer hits first pass
   through the gesture state machine (guarded gestures need arming), then the
   permission matrix, then dispatch.
   Keyboard/mouse fallback (accessibility): drag = pinch, scroll = swipe,
   wheel = zoom, arrows = rotate, digits = launch module, Enter = open selected,
   Tab = cycle selection, Home = reset view, f = freeze, l = privacy lock,
   m/w/s = launcher / workspaces / settings panels. */

import { useEffect, useRef } from "react";
import { useSceneStore } from "@/stores/scene";
import { useGestureStore } from "@/stores/gestures";
import { useSessionStore } from "@/stores/session";
import { useShellStore } from "@/stores/shell";
import { gestureToCommand, type ParsedCommand } from "@/core/ai/command-engine";
import { GestureStateMachine } from "@/core/gesture-engine/state-machine";
import { useVoiceStore } from "@/core/voice/store";
import { voiceManager } from "@/core/voice/manager";
import { MODULES } from "@/modules/registry";
import { audio } from "@/core/audio/synth";
import { audit } from "@/core/security/audit-log";

const machine = new GestureStateMachine();

function dispatchCommand(cmd: ParsedCommand) {
  const session = useSessionStore.getState();
  const scene = useSceneStore.getState();
  switch (cmd.type) {
    case "rotate":
      scene.swipe(
        (cmd.payload?.direction === "left" ? 1 : -1) * (Math.PI / 5),
        cmd.payload?.direction === "left" ? 2.5 : -2.5
      );
      break;
    case "expand": {
      const sel = scene.selectedCard;
      if (sel !== null) scene.expandModuleByIndex(sel);
      break;
    }
    case "collapse":
      scene.collapseModule();
      break;
    case "freeze": {
      const next = !session.frozen;
      session.setFrozen(next);
      audit("gesture", "freeze-toggle", { ok: true, detail: String(next) });
      break;
    }
    case "lock": {
      session.setPrivacyLocked(true);
      session.setVaultUnlocked(false);
      void import("@/core/security/vault").then(({ vault }) => vault.lock());
      audio.warningPulse();
      audit("gesture", "privacy-lock", { ok: true });
      break;
    }
    case "open": {
      const index = cmd.module
        ? MODULES.findIndex((m) => m.id === cmd.module)
        : -1;
      if (index >= 0) scene.openModule(index);
      else audio.readyChime();
      break;
    }
    case "launcher":
      useShellStore.getState().openPanel("launcher");
      break;
    case "workspace-save":
    case "workspace-load":
      useShellStore.getState().openPanel("workspaces");
      break;
    case "settings":
      useShellStore.getState().openPanel("settings");
      break;
    default:
      break;
  }
}

export function useGestureDispatcher() {
  const started = useRef(false);

  // --- voice/hand gestures → state machine → commands --------------------
  useEffect(() => {
    return useGestureStore.subscribe((s, prev) => {
      const g = s.lastGesture;
      if (!g || g.at === prev.lastGesture?.at) return;
      audio.unlock();

      const session = useSessionStore.getState();
      if (session.frozen && g.name !== "freeze") return;

      const hit = machine.feed(g);
      if (!hit) {
        useGestureStore.getState().setPhase("armed", g.name);
        audit("gesture", `armed:${g.name}`, { ok: true });
        return;
      }
      useGestureStore.getState().setPhase("idle");

      const verdict = gestureToCommand(hit.name);
      if (!verdict.allowed || !verdict.command) {
        audit("command", `rejected:${hit.name}`, { severity: "warn", ok: false });
        return;
      }

      const cmd = verdict.command;
      if (cmd.type === "rotate") {
        cmd.payload = { direction: hit.name === "swipe-left" ? "left" : "right" };
      }

      audio.gestureChime();
      dispatchCommand(cmd);
    });
  }, []);

  // --- mouse/keyboard fallback -------------------------------------------
  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const panelOpen = () => useShellStore.getState().panel !== "none";

    const onWheel = (e: WheelEvent) => {
      if (e.deltaY === 0 || panelOpen()) return;
      useSceneStore.getState().swipe(
        e.deltaY > 0 ? Math.PI / 4 : -Math.PI / 4,
        e.deltaY > 0 ? 2 : -2
      );
    };

    const onKey = (e: KeyboardEvent) => {
      const scene = useSceneStore.getState();
      const session = useSessionStore.getState();
      const target = e.target as HTMLElement | null;
      const typing =
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT" ||
        Boolean(target?.isContentEditable);

      if (e.key === "Escape") {
        const voice = useVoiceStore.getState().status;
        if (voice === "listening" || voice === "processing" || voice === "speaking" || voice === "awaiting-confirmation") {
          voiceManager.cancel();
          return;
        }
        if (panelOpen()) {
          useShellStore.getState().closePanel();
          return;
        }
        scene.collapseModule();
        return;
      }
      if (typing || panelOpen()) return;

      switch (e.key) {
        case "ArrowLeft":
          scene.swipe(Math.PI / 4, 2);
          break;
        case "ArrowRight":
          scene.swipe(-Math.PI / 4, -2);
          break;
        case "Tab": {
          e.preventDefault();
          const count = MODULES.length;
          const next = ((scene.selectedCard ?? -1) + 1) % count;
          scene.selectCard(next);
          break;
        }
        case "Enter": {
          const sel = scene.selectedCard;
          if (sel !== null) scene.openModule(sel);
          break;
        }
        case " ":
          e.preventDefault();
          scene.snapRigTo(Math.round(scene.rigAngle / (Math.PI * 2)) * Math.PI * 2);
          break;
        case "Home":
          scene.resetView();
          break;
        case "f": {
          const next = !session.frozen;
          session.setFrozen(next);
          audit("gesture", "freeze-toggle", { ok: true, detail: `keyboard:${next}` });
          break;
        }
        case "l":
          session.setPrivacyLocked(true);
          session.setVaultUnlocked(false);
          void import("@/core/security/vault").then(({ vault }) => vault.lock());
          audio.warningPulse();
          audit("gesture", "privacy-lock", { ok: true, detail: "keyboard" });
          break;
        case "m":
          useShellStore.getState().togglePanel("launcher");
          break;
        case "w":
          useShellStore.getState().togglePanel("workspaces");
          break;
        case "s":
          useShellStore.getState().togglePanel("settings");
          break;
        default:
          if (/^[0-9]$/.test(e.key)) {
            const index = Number(e.key) === 0 ? 9 : Number(e.key) - 1;
            if (index < MODULES.length) scene.openModule(index);
          }
      }
    };

    let touchStartX = 0;
    let touchStartY = 0;
    let touchActive = false;

    const onTouchStart = (e: TouchEvent) => {
      if (panelOpen() || e.touches.length !== 1) {
        touchActive = false;
        return;
      }
      const target = e.target as HTMLElement | null;
      if (target?.closest(".modal-overlay, .action-bar, .focus-chip, .voice-bar, button, input, select, textarea")) {
        touchActive = false;
        return;
      }
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
      touchActive = true;
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (!touchActive || panelOpen() || e.changedTouches.length === 0) return;
      touchActive = false;
      const dx = e.changedTouches[0].clientX - touchStartX;
      const dy = e.changedTouches[0].clientY - touchStartY;
      if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.25) {
        useSceneStore.getState().swipe(
          dx > 0 ? Math.PI / 4 : -Math.PI / 4,
          dx > 0 ? 2 : -2
        );
      }
    };

    window.addEventListener("wheel", onWheel, { passive: true });
    window.addEventListener("keydown", onKey);
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    return () => {
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchend", onTouchEnd);
    };
  }, []);
}