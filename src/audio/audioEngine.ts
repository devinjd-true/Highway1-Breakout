import { sim } from '../store/gameStore';

export type EngineVoice = 'v8' | 'h6' | 'i6';

function detectEngineVoice(carId: string): EngineVoice {
  if (carId.includes('911') || carId.includes('930') || carId.includes('porsche')) return 'h6';
  if (carId.includes('240z') || carId.includes('datsun')) return 'i6';
  return 'v8';
}

class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineOsc1: OscillatorNode | null = null;
  private engineOsc2: OscillatorNode | null = null;
  private engineSubOsc: OscillatorNode | null = null;
  private engineFilter: BiquadFilterNode | null = null;
  private engineGain: GainNode | null = null;

  private screechFilter: BiquadFilterNode | null = null;
  private screechGain: GainNode | null = null;
  private nitroGain: GainNode | null = null;
  private nitroFilter: BiquadFilterNode | null = null;
  private sirenOsc: OscillatorNode | null = null;
  private sirenGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private initialized = false;
  private muted = false;
  private sirenPhase = 0;
  private prevPoliceDist = 0;
  private hadPoliceDist = false;

  public unlock(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    try {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;

      this.ctx = new AC();
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.42;
      this.masterGain.connect(this.ctx.destination);

      // 6-gear procedural engine synth (sawtooth + triangle + sub-octave sine)
      this.engineFilter = this.ctx.createBiquadFilter();
      this.engineFilter.type = 'lowpass';
      this.engineFilter.frequency.value = 340;
      this.engineFilter.Q.value = 2.8;

      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.value = 0;

      this.engineOsc1 = this.ctx.createOscillator();
      this.engineOsc1.type = 'sawtooth';
      this.engineOsc1.frequency.value = 58;

      this.engineOsc2 = this.ctx.createOscillator();
      this.engineOsc2.type = 'triangle';
      this.engineOsc2.frequency.value = 116;

      this.engineSubOsc = this.ctx.createOscillator();
      this.engineSubOsc.type = 'sine';
      this.engineSubOsc.frequency.value = 29;

      this.engineOsc1.connect(this.engineFilter);
      this.engineOsc2.connect(this.engineFilter);
      this.engineSubOsc.connect(this.engineFilter);
      this.engineFilter.connect(this.engineGain);
      this.engineGain.connect(this.masterGain);
      this.engineOsc1.start();
      this.engineOsc2.start();
      this.engineSubOsc.start();

      // Shared white noise buffer for tire screech, nitro jet, exhaust backfire & impacts
      const len = this.ctx.sampleRate * 2;
      this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = this.noiseBuffer.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;

      const screechSrc = this.ctx.createBufferSource();
      screechSrc.buffer = this.noiseBuffer;
      screechSrc.loop = true;
      this.screechFilter = this.ctx.createBiquadFilter();
      this.screechFilter.type = 'bandpass';
      this.screechFilter.frequency.value = 1480;
      this.screechFilter.Q.value = 6.2;
      this.screechGain = this.ctx.createGain();
      this.screechGain.gain.value = 0;
      screechSrc.connect(this.screechFilter);
      this.screechFilter.connect(this.screechGain);
      this.screechGain.connect(this.masterGain);
      screechSrc.start();

      const nitroSrc = this.ctx.createBufferSource();
      nitroSrc.buffer = this.noiseBuffer;
      nitroSrc.loop = true;
      this.nitroFilter = this.ctx.createBiquadFilter();
      this.nitroFilter.type = 'bandpass';
      this.nitroFilter.frequency.value = 760;
      this.nitroFilter.Q.value = 1.4;
      this.nitroGain = this.ctx.createGain();
      this.nitroGain.gain.value = 0;
      nitroSrc.connect(this.nitroFilter);
      this.nitroFilter.connect(this.nitroGain);
      this.nitroGain.connect(this.masterGain);
      nitroSrc.start();

      // CHP Doppler police siren oscillator
      this.sirenOsc = this.ctx.createOscillator();
      this.sirenOsc.type = 'triangle';
      this.sirenOsc.frequency.value = 680;
      this.sirenGain = this.ctx.createGain();
      this.sirenGain.gain.value = 0;
      this.sirenOsc.connect(this.sirenGain);
      this.sirenGain.connect(this.masterGain);
      this.sirenOsc.start();

      this.initialized = true;
    } catch {
      // Ignore in headless environments without AudioContext support
    }
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(m ? 0 : 0.42, this.ctx.currentTime, 0.04);
    }
  }

  public pause(): void {
    if (
      !this.initialized ||
      !this.ctx ||
      !this.engineGain ||
      !this.screechGain ||
      !this.nitroGain ||
      !this.sirenGain
    ) {
      return;
    }
    const t = this.ctx.currentTime;
    this.engineGain.gain.setTargetAtTime(0, t, 0.03);
    this.screechGain.gain.setTargetAtTime(0, t, 0.03);
    this.nitroGain.gain.setTargetAtTime(0, t, 0.03);
    this.sirenGain.gain.setTargetAtTime(0, t, 0.05);
    this.hadPoliceDist = false;
  }

  /**
   * 0.72s ignition ritual:
   * - 0.00s..0.34s: starter motor crank pulses
   * - 0.30s..0.72s: deep V8 / Flat-6 / Inline-6 cold-start exhaust bark + noise puff
   */
  public playIgnitionSequence(carId = 'ferrari_458'): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const t = this.ctx.currentTime;
    const voice = detectEngineVoice(carId);

    // 1) Starter motor crank pulses (4 rhythmic pulses across 0.00s .. 0.34s)
    const crankOsc = this.ctx.createOscillator();
    const crankFilter = this.ctx.createBiquadFilter();
    const crankGain = this.ctx.createGain();
    crankOsc.type = 'sawtooth';
    crankOsc.frequency.setValueAtTime(voice === 'h6' ? 128 : voice === 'i6' ? 122 : 110, t);
    crankFilter.type = 'bandpass';
    crankFilter.frequency.setValueAtTime(420, t);
    crankFilter.Q.value = 1.6;
    crankGain.gain.setValueAtTime(0.001, t);
    for (let k = 0; k < 4; k++) {
      const st = t + k * 0.082;
      crankOsc.frequency.linearRampToValueAtTime(
        (voice === 'h6' ? 136 : voice === 'i6' ? 128 : 118) + k * 4,
        st + 0.03
      );
      crankGain.gain.linearRampToValueAtTime(0.22, st + 0.02);
      crankGain.gain.linearRampToValueAtTime(0.035, st + 0.072);
    }
    crankGain.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    crankOsc.connect(crankFilter);
    crankFilter.connect(crankGain);
    crankGain.connect(this.masterGain);
    crankOsc.start(t);
    crankOsc.stop(t + 0.37);

    // 2) Deep V8 / H6 / I6 cold-start exhaust bark (0.30s .. 0.72s)
    const barkBase = voice === 'h6' ? 74 : voice === 'i6' ? 68 : 56;
    const barkPeak = voice === 'h6' ? 235 : voice === 'i6' ? 215 : 190;
    const barkSettle = voice === 'h6' ? 92 : voice === 'i6' ? 84 : 70;

    const barkOsc = this.ctx.createOscillator();
    const barkHarm = this.ctx.createOscillator();
    const barkFilter = this.ctx.createBiquadFilter();
    const barkGain = this.ctx.createGain();
    barkOsc.type = 'sawtooth';
    barkHarm.type = 'triangle';
    barkOsc.frequency.setValueAtTime(barkBase, t + 0.30);
    barkOsc.frequency.exponentialRampToValueAtTime(barkPeak, t + 0.44);
    barkOsc.frequency.exponentialRampToValueAtTime(barkSettle, t + 0.72);
    barkHarm.frequency.setValueAtTime(barkBase * (voice === 'h6' ? 1.5 : 2.0), t + 0.30);
    barkHarm.frequency.exponentialRampToValueAtTime(barkPeak * (voice === 'h6' ? 1.5 : 2.0), t + 0.44);
    barkHarm.frequency.exponentialRampToValueAtTime(barkSettle * (voice === 'h6' ? 1.5 : 2.0), t + 0.72);

    barkFilter.type = 'lowpass';
    barkFilter.frequency.setValueAtTime(1650, t + 0.30);
    barkFilter.frequency.exponentialRampToValueAtTime(340, t + 0.72);
    barkFilter.Q.value = 3.2;

    barkGain.gain.setValueAtTime(0.001, t + 0.30);
    barkGain.gain.linearRampToValueAtTime(0.42, t + 0.39);
    barkGain.gain.exponentialRampToValueAtTime(0.001, t + 0.73);

    barkOsc.connect(barkFilter);
    barkHarm.connect(barkFilter);
    barkFilter.connect(barkGain);
    barkGain.connect(this.masterGain);
    barkOsc.start(t + 0.30);
    barkHarm.start(t + 0.30);
    barkOsc.stop(t + 0.75);
    barkHarm.stop(t + 0.75);

    // Subtle exhaust air burst accompanying cold-start bark
    if (this.noiseBuffer) {
      const burst = this.ctx.createBufferSource();
      burst.buffer = this.noiseBuffer;
      const bf = this.ctx.createBiquadFilter();
      bf.type = 'bandpass';
      bf.frequency.setValueAtTime(320, t + 0.31);
      bf.Q.value = 1.2;
      const bg = this.ctx.createGain();
      bg.gain.setValueAtTime(0.001, t + 0.31);
      bg.gain.linearRampToValueAtTime(0.24, t + 0.37);
      bg.gain.exponentialRampToValueAtTime(0.001, t + 0.68);
      burst.connect(bf);
      bf.connect(bg);
      bg.connect(this.masterGain);
      burst.start(t + 0.31);
      burst.stop(t + 0.70);
    }
  }

  public update(dt: number, active: boolean, carId = 'ferrari_458'): void {
    if (
      !this.initialized ||
      !this.ctx ||
      !this.engineOsc1 ||
      !this.engineOsc2 ||
      !this.engineSubOsc ||
      !this.engineFilter ||
      !this.engineGain ||
      !this.screechFilter ||
      !this.screechGain ||
      !this.nitroGain ||
      !this.nitroFilter ||
      !this.sirenGain ||
      !this.sirenOsc
    ) {
      return;
    }
    if (!active) {
      this.pause();
      return;
    }

    const t = this.ctx.currentTime;

    if (sim.ignitionAudioFired) {
      sim.ignitionAudioFired = false;
      this.playIgnitionSequence(carId);
    }

    // Always play one-shot wanted-cleared chime even if engine is off or cranking
    if (sim.wantedClearTrigger) {
      sim.wantedClearTrigger = false;
      this.playWantedCleared();
    }

    // Strictly SILENT engine loop when ignitionState is 'off' or during the 'cranking' one-shot
    if (sim.ignitionState !== 'running') {
      this.engineGain.gain.setTargetAtTime(0, t, 0.025);
      this.screechGain.gain.setTargetAtTime(0, t, 0.025);
      this.nitroGain.gain.setTargetAtTime(0, t, 0.025);
      if (sim.ignitionState === 'off') {
        this.sirenGain.gain.setTargetAtTime(0, t, 0.06);
        this.hadPoliceDist = false;
      }
      return;
    }

    // 6-gear procedural engine pitch & harmonics
    const voice = detectEngineVoice(carId);
    const baseIdle = voice === 'h6' ? 62 : voice === 'i6' ? 58 : 52;
    const baseFreq = baseIdle + sim.rpm * (voice === 'v8' ? 205 : 225) + (sim.gear - 1) * 11;
    const harmMult = voice === 'h6' ? 1.5 : voice === 'i6' ? 1.99 : 2.0;

    this.engineOsc1.frequency.setTargetAtTime(baseFreq, t, 0.035);
    this.engineOsc2.frequency.setTargetAtTime(baseFreq * harmMult, t, 0.035);
    this.engineSubOsc.frequency.setTargetAtTime(baseFreq * 0.5, t, 0.04);
    this.engineFilter.frequency.setTargetAtTime(
      280 + sim.rpm * 1750 + (sim.isNitro ? 820 : 0),
      t,
      0.045
    );
    this.engineGain.gain.setTargetAtTime(0.11 + sim.rpm * 0.16, t, 0.045);

    // Drift tire screech scaled by slip angle & speed
    const screechAmt = sim.isDrifting
      ? Math.min(0.16, Math.abs(sim.slipAngle) * 0.34 * Math.min(1, Math.abs(sim.speed) / 28))
      : 0;
    this.screechFilter.frequency.setTargetAtTime(1320 + Math.abs(sim.speed) * 6, t, 0.05);
    this.screechGain.gain.setTargetAtTime(screechAmt, t, 0.03);

    // Nitro jet roar
    this.nitroFilter.frequency.setTargetAtTime(640 + sim.rpm * 480, t, 0.05);
    this.nitroGain.gain.setTargetAtTime(sim.isNitro ? 0.24 : 0, t, 0.04);

    // Doppler CHP police siren based on radial closing velocity
    if (sim.wantedStars > 0 && sim.nearestPoliceActive[0]) {
      this.sirenPhase += dt * (2.6 + sim.wantedStars * 0.32);
      const dist = Math.hypot(
        sim.nearestPolicePos[0][0] - sim.x,
        sim.nearestPolicePos[0][2] - sim.z
      );
      let closingSpeed = 0;
      if (this.hadPoliceDist && dt > 0.001) {
        closingSpeed = (this.prevPoliceDist - dist) / dt;
      }
      this.prevPoliceDist = dist;
      this.hadPoliceDist = true;

      const doppler = Math.min(1.18, Math.max(0.84, 1 + closingSpeed * 0.0032));
      const baseSiren = Math.sin(this.sirenPhase) > 0 ? 880 : 620;
      const vol = Math.max(0, 1 - dist / 120) * 0.055;
      this.sirenOsc.frequency.setTargetAtTime(baseSiren * doppler, t, 0.05);
      this.sirenGain.gain.setTargetAtTime(vol, t, 0.08);
    } else {
      this.sirenGain.gain.setTargetAtTime(0, t, 0.1);
      this.hadPoliceDist = false;
    }

    // Event one-shots
    if (sim.impactTrigger > 0.05) {
      this.playImpact(Math.min(1, sim.impactTrigger));
      sim.impactTrigger = 0;
    }
    if (sim.nearMissTrigger) {
      sim.nearMissTrigger = false;
      this.playNearMissWhoosh(sim.nearMissPan);
    }
    if (sim.shiftTrigger) {
      sim.shiftTrigger = false;
      this.playShiftBackfire();
    }
    if (sim.coneHitTrigger) {
      sim.coneHitTrigger = false;
      this.playTone(270, 95, 0.085, 0.15, 'triangle');
    }
    if (sim.pedHitTrigger) {
      sim.pedHitTrigger = false;
      this.playTone(155, 42, 0.25, 0.28, 'sawtooth');
    }
  }

  private playShiftBackfire(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const t = this.ctx.currentTime;
    // Deep exhaust pop + short crackle noise
    this.playTone(145, 44, 0.11, 0.16, 'sawtooth');
    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(1100, t);
      f.frequency.exponentialRampToValueAtTime(220, t + 0.09);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.18, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
      src.connect(f);
      f.connect(g);
      g.connect(this.masterGain);
      src.start(t);
      src.stop(t + 0.11);
    }
  }

  private playNearMissWhoosh(pan: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const t = this.ctx.currentTime;
    const dest: AudioNode =
      typeof this.ctx.createStereoPanner === 'function'
        ? (() => {
            const sp = this.ctx!.createStereoPanner();
            sp.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), t);
            sp.connect(this.masterGain!);
            return sp;
          })()
        : this.masterGain;

    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const f = this.ctx.createBiquadFilter();
      f.type = 'bandpass';
      f.frequency.setValueAtTime(1100, t);
      f.frequency.exponentialRampToValueAtTime(240, t + 0.28);
      f.Q.value = 2.4;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.22, t + 0.08);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.30);
      src.connect(f);
      f.connect(g);
      g.connect(dest);
      src.start(t);
      src.stop(t + 0.32);
    } else {
      this.playTone(520, 140, 0.26, 0.18, 'sine');
    }
  }

  private playImpact(intensity: number): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const t = this.ctx.currentTime;
    this.playTone(118, 34, 0.2, Math.min(0.42, intensity * 0.36), 'square');
    if (this.noiseBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.setValueAtTime(700 + intensity * 600, t);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(Math.min(0.28, intensity * 0.24), t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      src.connect(f);
      f.connect(g);
      g.connect(this.masterGain);
      src.start(t);
      src.stop(t + 0.18);
    }
  }

  private playTone(
    f0: number,
    f1: number,
    dur: number,
    vol: number,
    type: OscillatorType
  ): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const t = this.ctx.currentTime;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g);
    g.connect(this.masterGain);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private playWantedCleared(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    const t = this.ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => {
      if (!this.ctx || !this.masterGain) return;
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'triangle';
      o.frequency.value = f;
      const st = t + i * 0.085;
      g.gain.setValueAtTime(0.001, st);
      g.gain.linearRampToValueAtTime(0.14, st + 0.03);
      g.gain.exponentialRampToValueAtTime(0.001, st + 0.4);
      o.connect(g);
      g.connect(this.masterGain);
      o.start(st);
      o.stop(st + 0.42);
    });
  }
}

export const audioEngine = new AudioEngine();
