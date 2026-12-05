import { describe, expect, it } from "vitest";
import {
  gestureToCommand,
  needsConfirmation,
  parseVoiceCommand,
  validateAIRequest,
} from "../core/ai/command-engine";

describe("command engine permission gates", () => {
  it("AI may request only allowlisted commands", () => {
    for (const type of ["open", "rotate", "expand", "collapse", "search", "explain", "query"]) {
      expect(validateAIRequest({ type: type as never }).allowed).toBe(true);
    }
  });

  it("AI may never request destructive, vault, or export commands", () => {
    for (const type of ["wipe", "lock", "unlock", "export", "settings", "gesture", "freeze"]) {
      const verdict = validateAIRequest({ type: type as never });
      expect(verdict.allowed, type).toBe(false);
    }
  });

  it("unknown gestures are rejected before any action", () => {
    const verdict = gestureToCommand("thumbs-up" as never);
    expect(verdict.allowed).toBe(false);
    const verdict2 = gestureToCommand("middle-finger" as never);
    expect(verdict2.allowed).toBe(false);
  });

  it("whitelisted gestures map to commands", () => {
    expect(gestureToCommand("fist").command?.type).toBe("lock");
    expect(gestureToCommand("swipe-left").command?.type).toBe("rotate");
    expect(gestureToCommand("freeze").command?.type).toBe("freeze");
  });

  it("high-severity commands require confirmation", () => {
    expect(needsConfirmation("wipe")).toBe(true);
    expect(needsConfirmation("export")).toBe(true);
    expect(needsConfirmation("settings")).toBe(true);
    expect(needsConfirmation("query")).toBe(true);
    expect(needsConfirmation("open")).toBe(false);
  });

  it("voice parser only emits typed, bounded commands", () => {
    expect(parseVoiceCommand("open stocks")).toEqual({ type: "open", module: "stocks" });
    expect(parseVoiceCommand("search quantum computing")).toEqual({
      type: "search",
      payload: { term: "quantum computing" },
    });
    expect(parseVoiceCommand("lock session")).toEqual({ type: "lock" });
    expect(parseVoiceCommand("settings")).toEqual({ type: "settings" });
    expect(parseVoiceCommand("launcher")).toEqual({ type: "launcher" });
    expect(parseVoiceCommand("workspace")).toEqual({ type: "workspace-load" });
    expect(parseVoiceCommand("save workspace")).toEqual({ type: "workspace-save" });
  });

  it("launcher and workspace commands stay out of the AI allowlist", () => {
    for (const type of ["launcher", "workspace-save", "workspace-load"]) {
      const verdict = validateAIRequest({ type: type as never });
      expect(verdict.allowed, type).toBe(false);
    }
  });

  it('"open app" and friends resolve to the launcher instead of a silent no-op', () => {
    expect(parseVoiceCommand("open app")).toEqual({ type: "launcher" });
    expect(parseVoiceCommand("open vyom")).toEqual({ type: "launcher" });
    expect(parseVoiceCommand("show the home menu")).toEqual({ type: "launcher" });
    // real modules still route to open
    expect(parseVoiceCommand("open weather")).toEqual({ type: "open", module: "weather" });
  });
});