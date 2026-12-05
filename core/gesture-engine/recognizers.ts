/* Gesture recognizers — Section 2.4/2.5.
   Pure functions over the 21 MediaPipe hand landmarks. Stateful per hand:
   pinch hold, circle buffer, freeze window, swipe velocity. Output is a typed
   GestureEvent; the command engine validates against the whitelist before any
   action is taken. */

import type { GestureName } from "../security/permissions";

export interface Landmark {
  x: number;
  y: number;
  z: number;
}

export interface HandResult {
  landmarks: Landmark[];
  score: number;
  handedness: string;
}

export interface GestureHit {
  name: GestureName;
  confidence: number;
}

// MediaPipe hand landmark indices
const WRIST = 0;
const THUMB_TIP = 4;
const INDEX_MCP = 5;
const INDEX_TIP = 8;
const MIDDLE_MCP = 9;
const MIDDLE_TIP = 12;
const RING_MCP = 13;
const RING_TIP = 16;
const PINKY_MCP = 17;
const PINKY_TIP = 20;

function dist(a: Landmark, b: Landmark): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}

function palmCenter(landmarks: Landmark[]): Landmark {
  return {
    x: (landmarks[WRIST].x + landmarks[MIDDLE_MCP].x) / 2,
    y: (landmarks[WRIST].y + landmarks[MIDDLE_MCP].y) / 2,
    z: (landmarks[WRIST].z + landmarks[MIDDLE_MCP].z) / 2,
  };
}

function handSize(landmarks: Landmark[]): number {
  return Math.max(1e-4, dist(landmarks[WRIST], landmarks[MIDDLE_MCP]));
}

const GESTURE_COOLDOWN_MS = 350;
const FREEZE_MS = 2000;

interface HandState {
  pinchHeld: boolean;
  lastPinch: number;
  lastEmit: Record<string, number>;
  circle: { p: Landmark; t: number }[];
  freeze: { p: Landmark; t: number }[];
  prevPalm: Landmark | null;
  prevT: number;
  swipeAccum: number;
  swipeT: number;
  lastPalmZ: number;
  pullT: number;
}

export class GestureRecognizer {
  private hands = new Map<string, HandState>();

  update(results: HandResult[], timestampMs: number): GestureHit[] {
    const hits: GestureHit[] = [];
    for (const hand of results) {
      const key = hand.handedness === "Left" ? "L" : "R";
      const state = this.state(key);
      this.recognize(hand, state, timestampMs, hits);
    }
    // hands that disappeared
    this.hands.clear();
    for (const h of results) {
      this.hands.set(h.handedness === "Left" ? "L" : "R", this.state(h.handedness === "Left" ? "L" : "R"));
    }
    return hits;
  }

  private state(key: string): HandState {
    let s = this.hands.get(key);
    if (!s) {
      s = {
        pinchHeld: false,
        lastPinch: 0,
        lastEmit: {},
        circle: [],
        freeze: [],
        prevPalm: null,
        prevT: 0,
        swipeAccum: 0,
        swipeT: 0,
        lastPalmZ: 0,
        pullT: 0,
      };
      this.hands.set(key, s);
    }
    return s;
  }

  private recognize(
    hand: HandResult,
    s: HandState,
    t: number,
    hits: GestureHit[]
  ): void {
    const lm = hand.landmarks;
    const size = handSize(lm);
    const center = palmCenter(lm);

    // --- pinch -----------------------------------------------------------
    const pinchRatio = dist(lm[THUMB_TIP], lm[INDEX_TIP]) / size;
    const pinched = pinchRatio < 0.4;
    if (pinched && !s.pinchHeld) {
      s.pinchHeld = true;
      s.lastPinch = t;
      this.emit(s, hits, "pinch-hold", 0.9);
    } else if (!pinched && s.pinchHeld) {
      const held = t - s.lastPinch;
      s.pinchHeld = false;
      this.emit(s, hits, "pinch-release", held > 180 ? 0.95 : 0.8);
    }

    // --- open / closed (fist) --------------------------------------------
    const tipAvg =
      (dist(lm[INDEX_TIP], center) +
        dist(lm[MIDDLE_TIP], center) +
        dist(lm[RING_TIP], center) +
        dist(lm[PINKY_TIP], center)) /
      4 /
      size;
    if (tipAvg < 1.15 && !s.pinchHeld) {
      this.emit(s, hits, "fist", 0.92);
    }

    // --- circle (reserved for AI activation) ------------------------------
    s.circle.push({ p: lm[INDEX_TIP], t });
    s.circle = s.circle.filter((e) => t - e.t < 1200);
    if (s.circle.length >= 14) {
      const pts = s.circle;
      let turn = 0;
      for (let i = 2; i < pts.length; i++) {
        const a = pts[i - 2].p;
        const b = pts[i - 1].p;
        const c = pts[i].p;
        const ang1 = Math.atan2(b.y - a.y, b.x - a.x);
        const ang2 = Math.atan2(c.y - b.y, c.x - b.x);
        let d = ang2 - ang1;
        while (d > Math.PI) d -= 2 * Math.PI;
        while (d < -Math.PI) d += 2 * Math.PI;
        turn += d;
      }
      const start = pts[0].p;
      const end = pts[pts.length - 1].p;
      const span = dist(start, end);
      const centroid = {
        x: pts.reduce((sum, e) => sum + e.p.x, 0) / pts.length,
        y: pts.reduce((sum, e) => sum + e.p.y, 0) / pts.length,
      };
      const radius =
        pts.reduce((sum, e) => sum + Math.hypot(e.p.x - centroid.x, e.p.y - centroid.y), 0) /
        pts.length;
      if (Math.abs(turn) > 5.3 && span < radius * 0.55 && radius > 0.015) {
        this.emit(s, hits, "circle", 0.9);
        s.circle = [];
      }
    }

    // --- swipe ------------------------------------------------------------
    if (s.prevPalm) {
      const dx = center.x - s.prevPalm.x;
      const dtMs = t - s.prevT;
      if (dtMs > 0) {
        const vx = dx / dtMs; // normalized / ms
        s.swipeAccum += dx;
        if (t - s.swipeT > 90 && Math.abs(s.swipeAccum) > 0.045) {
          this.emit(s, hits, s.swipeAccum < 0 ? "swipe-left" : "swipe-right", 0.85);
          s.swipeAccum = 0;
          s.swipeT = t;
        }
      }
    } else {
      s.swipeT = t;
    }
    s.prevPalm = center;
    s.prevT = t;

    // --- freeze (palm held still 2s) ---------------------------------------
    s.freeze.push({ p: center, t });
    s.freeze = s.freeze.filter((e) => t - e.t < FREEZE_MS + 300);
    if (s.freeze.length > 3) {
      const first = s.freeze[0];
      const radius = dist(first.p, center);
      const duration = t - first.t;
      if (duration >= FREEZE_MS && radius < 0.006) {
        this.emit(s, hits, "freeze", 0.8);
        s.freeze = [];
      }
    }

    // --- pull / push -------------------------------------------------------
    if (s.lastPalmZ !== 0) {
      const dz = center.z - s.lastPalmZ;
      if (Math.abs(dz) > 0.02 && t - s.pullT > 400) {
        this.emit(s, hits, dz < 0 ? "pull" : "push", 0.7);
        s.pullT = t;
      }
    }
    s.lastPalmZ = center.z;
  }

  private emit(s: HandState, hits: GestureHit[], name: GestureName, confidence: number): void {
    const last = s.lastEmit[name] ?? 0;
    if (performance.now() - last < GESTURE_COOLDOWN_MS) return;
    s.lastEmit[name] = performance.now();
    hits.push({ name, confidence });
  }
}
