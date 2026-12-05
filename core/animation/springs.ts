/* Spring physics — the only easing VYOM ever uses. No linear easing anywhere.
   Simple critically/under-damped mass-spring-damper solvers that live inside
   the render loop (no DOM animation library needed). */

export interface SpringConfig {
  stiffness: number;
  damping: number;
  mass?: number;
}

/** Spring presets owned by card states (Section 2.6). */
export const springPresets = {
  idle: { stiffness: 40, damping: 10, mass: 1 },
  hover: { stiffness: 90, damping: 14 },
  selected: { stiffness: 140, damping: 16 },
  expanded: { stiffness: 120, damping: 13, mass: 1.2 }, // elastic overshoot
  focus: { stiffness: 320, damping: 34, mass: 0.8 }, // sharp, confident
  dragging: { stiffness: 60, damping: 18 }, // critically damped lag
  camera: { stiffness: 6, damping: 3.4, mass: 1.4 },
  orbit: { stiffness: 14, damping: 8 },
  rig: { stiffness: 55, damping: 11 },
  reclaim: { stiffness: 24, damping: 9 },
  boot: { stiffness: 26, damping: 8 },
} satisfies Record<string, SpringConfig>;

export class Spring {
  private x = 0;
  private v = 0;
  private target = 0;

  constructor(private config: SpringConfig) {}

  setConfig(config: SpringConfig): void {
    this.config = config;
  }

  setTarget(t: number): void {
    this.target = t;
  }

  snapTo(value: number): void {
    this.x = value;
    this.target = value;
    this.v = 0;
  }

  get value(): number {
    return this.x;
  }

  get targetValue(): number {
    return this.target;
  }

  get done(): boolean {
    return Math.abs(this.x - this.target) < 0.0005 && Math.abs(this.v) < 0.0005;
  }

  update(dt: number): number {
    if (!Number.isFinite(dt) || dt <= 0) return this.x;
    const clampedDt = Math.min(dt, 0.05);
    const maxStep = 1 / 120;
    const steps = Math.max(1, Math.ceil(clampedDt / maxStep));
    const h = clampedDt / steps;
    const { stiffness, damping, mass = 1 } = this.config;
    for (let i = 0; i < steps; i++) {
      const force = -stiffness * (this.x - this.target) - damping * this.v;
      this.v += (force / mass) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

/** A spring of THREE.Vector3 values (driven component-wise). */
export class SpringVector3 {
  private comps: [Spring, Spring, Spring];

  constructor(config: SpringConfig) {
    this.comps = [new Spring(config), new Spring(config), new Spring(config)];
  }

  setConfig(config: SpringConfig): void {
    for (const s of this.comps) s.setConfig(config);
  }

  setTarget(x: number, y: number, z: number): void {
    this.comps[0].setTarget(x);
    this.comps[1].setTarget(y);
    this.comps[2].setTarget(z);
  }

  snapTo(x: number, y: number, z: number): void {
    this.comps[0].snapTo(x);
    this.comps[1].snapTo(y);
    this.comps[2].snapTo(z);
  }

  get done(): boolean {
    return this.comps.every((c) => c.done);
  }

  update(dt: number, out: { x: number; y: number; z: number }): void {
    out.x = this.comps[0].update(dt);
    out.y = this.comps[1].update(dt);
    out.z = this.comps[2].update(dt);
  }
}

/** Momentum / damping helper for swipe velocity → orbit drift. */
export class Momentum {
  private velocity = 0;

  constructor(private readonly damping: number) {}

  set velocityValue(v: number) {
    this.velocity = v;
  }

  update(dt: number): number {
    if (!Number.isFinite(dt) || dt <= 0) return this.velocity;
    const clampedDt = Math.min(dt, 0.05);
    this.velocity *= Math.pow(this.damping, clampedDt * 60);
    if (Math.abs(this.velocity) < 0.0001) this.velocity = 0;
    return this.velocity;
  }

  get current(): number {
    return this.velocity;
  }
}
