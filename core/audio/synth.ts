/* Procedural audio — Section 3.6 (Phase 2 space, wired early).
   All UI sound is synthesized with the Web Audio API — no voice samples. A
   master bus with ducking so TTS (Phase 2) can speak over UI ticks. */

export class AudioManager {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private duck: GainNode | null = null;
  private padOscs: OscillatorNode[] = [];

  private ensure(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.6;
      this.master.connect(this.ctx.destination);
      this.duck = this.ctx.createGain();
      this.duck.gain.value = 1;
      this.duck.connect(this.master);
    }
    if (this.ctx.state === "suspended") void this.ctx.resume().catch(() => undefined);
    return this.ctx;
  }

  /** Must be called from a user gesture (autoplay policy). */
  unlock(): void {
    this.ensure();
  }

  get running(): boolean {
    return this.ctx?.state === "running";
  }

  /** Pan space: -1..1 → panner position (HRTF with StereoPanner/duck fallback). */
  private spatial(pan: number): AudioNode {
    const ctx = this.ctx!;
    const fallback = this.duck!;
    try {
      if (typeof ctx.createPanner === "function") {
        const panner = ctx.createPanner();
        panner.panningModel = "HRTF";
        if (typeof panner.setPosition === "function") {
          panner.setPosition(pan * 2, 0.2, 0.5);
        }
        panner.connect(fallback);
        return panner;
      }
      if (typeof ctx.createStereoPanner === "function") {
        const stereo = ctx.createStereoPanner();
        stereo.pan.value = Math.max(-1, Math.min(1, pan));
        stereo.connect(fallback);
        return stereo;
      }
    } catch {
      /* restricted audio contexts fall back to main bus */
    }
    return fallback;
  }

  tone(
    freq: number,
    opts: { type?: OscillatorType; dur?: number; gain?: number; pan?: number; attack?: number } = {}
  ): void {
    const ctx = this.ensure();
    if (!ctx || !this.duck) return;
    const { type = "sine", dur = 0.18, gain = 0.08, pan = 0, attack = 0.01 } = opts;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.linearRampToValueAtTime(gain, ctx.currentTime + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
    const dest = pan === 0 ? this.duck : this.spatial(pan);
    osc.connect(g);
    g.connect(dest);
    osc.start();
    osc.stop(ctx.currentTime + dur + 0.02);
  }

  /** UI tick panned toward gesture origin. */
  tick(pan = 0): void {
    this.tone(520, { type: "triangle", dur: 0.05, gain: 0.03, pan });
  }

  /** Chime when a gesture is recognized. */
  gestureChime(pan = 0): void {
    this.tone(440, { type: "sine", dur: 0.16, gain: 0.05, pan });
    this.tone(660, { type: "sine", dur: 0.2, gain: 0.04, pan });
  }

  /** "Ready" chime at the end of boot. */
  readyChime(): void {
    this.tone(392, { type: "sine", dur: 0.35, gain: 0.06 });
    setTimeout(() => this.tone(523.25, { type: "sine", dur: 0.35, gain: 0.06 }), 120);
    setTimeout(() => this.tone(659.25, { type: "sine", dur: 0.7, gain: 0.07 }), 240);
  }

  /** Privacy-lock warning pulse (orange state). */
  warningPulse(): void {
    for (let i = 0; i < 3; i++) {
      setTimeout(() => this.tone(196, { type: "sawtooth", dur: 0.12, gain: 0.04 }), i * 180);
    }
  }

  /** Ambient pad that swells with system state. */
  startPad(): void {
    const ctx = this.ensure();
    if (!ctx || !this.duck || this.padOscs.length > 0) return;
    const freqs = [55, 82.4, 110];
    for (const f of freqs) {
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.value = f;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, ctx.currentTime);
      g.gain.linearRampToValueAtTime(0.012, ctx.currentTime + 3);
      osc.connect(g);
      g.connect(this.duck);
      osc.start();
      this.padOscs.push(osc);
    }
  }

  stopPad(): void {
    for (const osc of this.padOscs) {
      try {
        osc.stop();
      } catch {
        /* already stopped */
      }
    }
    this.padOscs = [];
  }

  /** Duck UI audio while TTS speaks (Phase 2). 1 = full duck. */
  setDuck(amount: number): void {
    if (!this.duck) return;
    this.duck.gain.setTargetAtTime(1 - amount, this.ctx?.currentTime ?? 0, 0.05);
  }
}

export const audio = new AudioManager();
