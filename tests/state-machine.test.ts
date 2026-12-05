import { describe, expect, it, vi } from "vitest";
import { GestureStateMachine } from "../core/gesture-engine/state-machine";

function hit(name: string, confidence = 0.9) {
  return { name: name as never, confidence, at: performance.now() };
}

describe("gesture state machine (guarded gestures)", () => {
  it("casual gestures confirm immediately", () => {
    const m = new GestureStateMachine();
    expect(m.feed(hit("swipe-left"))).not.toBeNull();
    expect(m.state.phase).toBe("idle");
  });

  it("fist is armed first, then confirmed on second detection", () => {
    const m = new GestureStateMachine();
    expect(m.feed(hit("fist"))).toBeNull();
    expect(m.state.phase).toBe("armed");
    expect(m.state.armedGesture).toBe("fist");
    expect(m.feed(hit("fist"))).not.toBeNull();
    expect(m.state.phase).toBe("idle");
  });

  it("a different gesture disarms the pending arm", () => {
    const m = new GestureStateMachine();
    m.feed(hit("circle"));
    expect(m.state.phase).toBe("armed");
    m.feed(hit("swipe-left"));
    expect(m.state.phase).toBe("idle");
    expect(m.state.armedGesture).toBeNull();
  });

  it("a stale arm expires after the window", () => {
    vi.useFakeTimers();
    try {
      const m = new GestureStateMachine();
      m.feed(hit("fist"));
      vi.advanceTimersByTime(3000);
      const next = m.feed(hit("fist"));
      expect(next).toBeNull(); // re-arms instead of confirming
      expect(m.state.phase).toBe("armed");
    } finally {
      vi.useRealTimers();
    }
  });

  it("disarm clears the armed state", () => {
    const m = new GestureStateMachine();
    m.feed(hit("circle"));
    m.disarm();
    expect(m.state.phase).toBe("idle");
    expect(m.state.armedGesture).toBeNull();
  });
});
