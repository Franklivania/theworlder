import type { MusicPreset } from "../themes/themes";

// Procedural, original soundtracks. Every voice is synthesised (Karplus–Strong strings,
// FM-ish bells, pitched drums, filtered noise), so nothing here is a recording or a known melody.

const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];

interface Voice {
  bpm: number;
  stepsPerBeat: number;
  scale: number[]; // midi notes used by melody + sfx
  setup?: (e: AudioEngine, bus: GainNode) => () => void;
  step: (e: AudioEngine, i: number, t: number, bus: GainNode, state: Record<string, number>) => void;
}

export class AudioEngine {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private musicGain!: GainNode;
  private sfxGain!: GainNode;
  reverbSend!: GainNode;
  private noiseBuf!: AudioBuffer;
  private ksCache = new Map<string, AudioBuffer>();
  private current: { name: MusicPreset; seed: string; bus: GainNode; cleanup: () => void; voice: Voice; state: Record<string, number> } | null = null;
  private stepIndex = 0;
  private nextTime = 0;
  private timer = 0;
  muted = false;
  detune = 0; // cents, per-country key
  private tempo = 1;

  async start() {
    try {
      await this.boot();
    } catch (e) {
      console.warn("audio unavailable", e);
    }
  }

  private async boot() {
    if (this.ctx) {
      if (this.ctx.state !== "running") await this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 3;
    this.master.connect(comp).connect(ctx.destination);
    this.musicGain = ctx.createGain();
    this.musicGain.gain.value = 0.55;
    this.sfxGain = ctx.createGain();
    this.sfxGain.gain.value = 0.5;
    this.musicGain.connect(this.master);
    this.sfxGain.connect(this.master);

    // reverb + a soft dotted delay give everything the same "space"
    const rev = ctx.createConvolver();
    rev.buffer = this.impulse(3.4);
    const revOut = ctx.createGain();
    revOut.gain.value = 0.55;
    this.reverbSend = ctx.createGain();
    this.reverbSend.connect(rev).connect(revOut).connect(this.master);

    const n = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = n.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuf = n;

    this.nextTime = ctx.currentTime + 0.1;
    this.timer = window.setInterval(this.schedule, 25);
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (!this.ctx) return;
    this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.2);
  }

  setPreset(name: MusicPreset, seed = "") {
    let h = 0;
    for (const ch of seed) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    this.detune = seed ? ((h % 7) - 3) * 100 : 0;
    this.tempo = seed ? 0.92 + ((h >> 3) % 17) / 100 : 1;
    if (!this.ctx) return;
    if (this.current?.name === name && this.current.seed === seed) return;
    const ctx = this.ctx;
    const old = this.current;
    if (old) {
      old.bus.gain.setTargetAtTime(0, ctx.currentTime, 0.6);
      setTimeout(() => {
        old.cleanup();
        old.bus.disconnect();
      }, 3500);
    }
    const bus = ctx.createGain();
    bus.gain.value = 0;
    bus.gain.setTargetAtTime(1, ctx.currentTime + 0.3, 0.8);
    bus.connect(this.musicGain);
    const send = ctx.createGain();
    send.gain.value = 0.6;
    bus.connect(send).connect(this.reverbSend);
    const voice = VOICES[name] ?? VOICES.atlas;
    const cleanup = voice.setup?.(this, bus) ?? (() => {});
    this.current = { name, seed, bus, cleanup, voice, state: {} };
    this.stepIndex = 0;
  }

  // ---------- sfx ----------
  sfx(kind: "hover" | "click" | "select" | "open") {
    if (!this.ctx || this.muted || this.ctx.state !== "running") return;
    try {
      this.playSfx(kind);
    } catch {}
  }

  private playSfx(kind: "hover" | "click" | "select" | "open") {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + 0.005;
    const scale = this.current?.voice.scale ?? VOICES.atlas.scale;
    const bus = this.sfxGain;
    if (kind === "hover") this.pluck(t, mtof(pick(scale) + 12), 0.08, bus, 0.6, 0.6);
    if (kind === "click") {
      this.pluck(t, mtof(scale[0] + 12), 0.14, bus, 0.7, 0.9);
      this.pluck(t + 0.07, mtof(scale[2 % scale.length] + 12), 0.12, bus, 0.7, 0.9);
    }
    if (kind === "open") this.bell(t, mtof(scale[scale.length - 1] + 12), 0.06, bus);
    if (kind === "select") {
      this.whoosh(t, 1.2, 0.18, bus);
      scale.slice(0, 3).forEach((m, i) => this.bell(t + 0.25 + i * 0.09, mtof(m + 12), 0.08, bus));
    }
  }

  // ---------- scheduler ----------
  private schedule = () => {
    const ctx = this.ctx;
    if (!ctx || !this.current) return;
    const v = this.current.voice;
    const stepDur = 60 / (v.bpm * this.tempo) / v.stepsPerBeat;
    while (this.nextTime < ctx.currentTime + 0.12) {
      try {
        v.step(this, this.stepIndex, this.nextTime, this.current.bus, this.current.state);
      } catch (err) {
        console.warn(err);
      }
      this.stepIndex++;
      this.nextTime += stepDur * (this.stepIndex % 2 === 1 ? 1.04 : 0.96); // gentle swing
    }
  };

  // ---------- instruments ----------
  private impulse(seconds: number) {
    const ctx = this.ctx!;
    const len = Math.floor(ctx.sampleRate * seconds);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
    }
    return buf;
  }

  private ks(freq: number, decay: number, bright: number) {
    const key = `${freq.toFixed(1)}|${decay}|${bright}`;
    const hit = this.ksCache.get(key);
    if (hit) return hit;
    const ctx = this.ctx!;
    const sr = ctx.sampleRate;
    const len = Math.floor(sr * 2.6);
    const buf = ctx.createBuffer(1, len, sr);
    const out = buf.getChannelData(0);
    const period = Math.max(2, Math.round(sr / freq));
    const line = new Float32Array(period);
    for (let i = 0; i < period; i++) line[i] = Math.random() * 2 - 1;
    let idx = 0;
    for (let i = 0; i < len; i++) {
      const cur = line[idx];
      const next = line[(idx + 1) % period];
      out[i] = cur;
      line[idx] = decay * (bright * cur + (1 - bright) * 0.5 * (cur + next));
      idx = (idx + 1) % period;
    }
    // fade tail
    for (let i = len - 2000; i < len; i++) out[i] *= (len - i) / 2000;
    this.ksCache.set(key, buf);
    return buf;
  }

  pluck(t: number, freq: number, gain: number, bus: AudioNode, decay = 0.996, bright = 0.5, slideTo?: number) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.ks(freq, decay, bright);
    src.detune.value = this.detune;
    if (slideTo) src.playbackRate.setTargetAtTime(slideTo / freq, t + 0.12, 0.09);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 2.5);
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.random() * 0.8 - 0.4;
    src.connect(g).connect(pan).connect(bus);
    src.start(t);
    src.stop(t + 2.6);
  }

  bell(t: number, freq: number, gain: number, bus: AudioNode, len = 3) {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    g.connect(bus);
    [1, 2.76, 5.4].forEach((r, i) => {
      const o = ctx.createOscillator();
      o.type = "sine";
      o.frequency.value = freq * r;
      o.detune.value = this.detune;
      const og = ctx.createGain();
      og.gain.value = [1, 0.35, 0.12][i];
      o.connect(og).connect(g);
      o.start(t);
      o.stop(t + len);
    });
  }

  kalimba(t: number, freq: number, gain: number, bus: AudioNode) {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.2);
    g.connect(bus);
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.value = freq;
    o.detune.value = this.detune;
    const o2 = ctx.createOscillator();
    o2.type = "sine";
    o2.frequency.value = freq * 5.95;
    o2.detune.value = this.detune;
    const g2 = ctx.createGain();
    g2.gain.setValueAtTime(0.25, t);
    g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
    o.connect(g);
    o2.connect(g2).connect(g);
    o.start(t); o2.start(t);
    o.stop(t + 1.3); o2.stop(t + 0.2);
  }

  drum(t: number, f0: number, f1: number, decay: number, gain: number, bus: AudioNode, bend = 0) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + decay * 0.5);
    if (bend) o.frequency.setTargetAtTime(f1 * bend, t + decay * 0.5, decay * 0.3);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    o.connect(g).connect(bus);
    o.start(t);
    o.stop(t + decay + 0.05);
    this.noise(t, 0.02, gain * 0.25, bus, 3000, 1);
  }

  noise(t: number, dur: number, gain: number, bus: AudioNode, freq = 6000, q = 0.8) {
    const ctx = this.ctx!;
    const s = ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(bus);
    s.start(t, Math.random());
    s.stop(t + dur + 0.02);
  }

  whoosh(t: number, dur: number, gain: number, bus: AudioNode) {
    const ctx = this.ctx!;
    const s = ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.Q.value = 1.4;
    f.frequency.setValueAtTime(300, t);
    f.frequency.exponentialRampToValueAtTime(3200, t + dur * 0.6);
    f.frequency.exponentialRampToValueAtTime(600, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + dur * 0.4);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(bus);
    s.start(t);
    s.stop(t + dur + 0.05);
  }

  flute(t: number, freq: number, dur: number, gain: number, bus: AudioNode) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = "triangle";
    o.frequency.setValueAtTime(freq * 0.97, t);
    o.frequency.linearRampToValueAtTime(freq, t + 0.25);
    o.detune.value = this.detune;
    const vib = ctx.createOscillator();
    vib.frequency.value = 5;
    const vg = ctx.createGain();
    vg.gain.setValueAtTime(0, t);
    vg.gain.linearRampToValueAtTime(freq * 0.012, t + dur * 0.6);
    vib.connect(vg).connect(o.frequency);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = freq * 3;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.3);
    g.gain.setValueAtTime(gain, t + dur - 0.4);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(lp).connect(g).connect(bus);
    o.start(t); vib.start(t);
    o.stop(t + dur); vib.stop(t + dur);
    this.noise(t, 0.35, gain * 0.3, bus, freq * 2, 2);
  }

  /** Sustained pad/drone. Returns a stop function. */
  pad(freqs: number[], gain: number, bus: AudioNode, type: OscillatorType = "triangle", cutoff = 900) {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.gain.value = 0;
    g.gain.setTargetAtTime(gain, ctx.currentTime, 1.5);
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = cutoff;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoG = ctx.createGain();
    lfoG.gain.value = cutoff * 0.35;
    lfo.connect(lfoG).connect(lp.frequency);
    lfo.start();
    lp.connect(g).connect(bus);
    const oscs = freqs.flatMap((f) =>
      [-4, 4].map((det) => {
        const o = ctx.createOscillator();
        o.type = type;
        o.frequency.value = f;
        o.detune.value = det + this.detune;
        o.connect(lp);
        o.start();
        return o;
      }),
    );
    return (fade = 1.2) => {
      const now = ctx.currentTime;
      g.gain.setTargetAtTime(0, now, fade / 3);
      setTimeout(() => {
        oscs.forEach((o) => o.stop());
        lfo.stop();
        g.disconnect();
      }, fade * 1000 + 600);
    };
  }

  wind(gain: number, bus: AudioNode) {
    const ctx = this.ctx!;
    const s = ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    s.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = "bandpass";
    f.Q.value = 0.9;
    f.frequency.value = 500;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.09;
    const lg = ctx.createGain();
    lg.gain.value = 320;
    lfo.connect(lg).connect(f.frequency);
    const g = ctx.createGain();
    g.gain.value = gain;
    s.connect(f).connect(g).connect(bus);
    s.start();
    lfo.start();
    return () => {
      s.stop();
      lfo.stop();
    };
  }
}

// ---------- the soundtracks ----------
const walk = (state: Record<string, number>, scale: number[], key = "m") => {
  const i = (state[key] ?? Math.floor(scale.length / 2)) + pick([-2, -1, -1, 1, 1, 2, 0]);
  state[key] = Math.max(0, Math.min(scale.length - 1, i));
  return scale[state[key]];
};

const JAPAN = [62, 64, 65, 69, 70, 74, 76, 77, 81]; // D hirajoshi
const NIGERIA = [65, 67, 69, 72, 74, 77, 79, 81]; // F major pentatonic
const CANADA = [62, 64, 66, 69, 71, 74, 76, 78]; // D major pentatonic + colour
const EGYPT = [62, 63, 66, 67, 69, 70, 72, 74]; // D hijaz
const INDIA = [60, 62, 64, 66, 67, 69, 71, 72, 74]; // C yaman
const ATLAS = [60, 62, 64, 66, 67, 71, 72, 74, 76]; // C lydian
const AMERICAS = [64, 67, 69, 71, 74, 76, 79]; // E minor pentatonic
const OCEANIA = [67, 69, 71, 74, 76, 79, 81]; // G major pentatonic

const VOICES: Record<string, Voice> = {
  atlas: {
    bpm: 56, stepsPerBeat: 2, scale: ATLAS,
    setup: (e, bus) => e.pad([mtof(48), mtof(55), mtof(64), mtof(66)].map((f) => f), 0.05, bus, "sine", 700),
    step: (e, i, t, bus, s) => {
      if (i % 3 === 0 && Math.random() < 0.6) e.bell(t, mtof(walk(s, ATLAS)), 0.05, bus, 4);
      if (i % 16 === 8 && Math.random() < 0.5) e.bell(t, mtof(ATLAS[0] - 12), 0.04, bus, 6);
    },
  },
  japan: {
    bpm: 66, stepsPerBeat: 2, scale: JAPAN,
    setup: (e, bus) => e.pad([mtof(38), mtof(45)], 0.045, bus, "triangle", 500),
    step: (e, i, t, bus, s) => {
      if (i % 2 === 0 && Math.random() < 0.55) {
        const n = walk(s, JAPAN);
        e.pluck(t, mtof(n), 0.22, bus, 0.997, 0.45);
        if (Math.random() < 0.2) e.pluck(t + 0.09, mtof(n + 5), 0.12, bus, 0.997, 0.45);
      }
      if (i % 16 === 0) e.bell(t, mtof(50), 0.05, bus, 5);
      if (i % 32 === 20) e.flute(t, mtof(pick([74, 76, 77, 81])), 2.6, 0.06, bus);
    },
  },
  nigeria: {
    bpm: 104, stepsPerBeat: 4, scale: NIGERIA,
    step: (e, i, t, bus, s) => {
      const b = i % 16;
      if ([0, 3, 6, 8, 11, 14].includes(b) && Math.random() < 0.85) e.kalimba(t, mtof(walk(s, NIGERIA)), 0.12, bus);
      if (b === 0) e.drum(t, mtof(41) * 2, mtof(41), 0.5, 0.28, bus);
      if (b === 8) e.drum(t, mtof(36) * 2, mtof(36), 0.5, 0.24, bus);
      // talking drum: squeezed pitch bends answer the melody
      if (b === 6 || b === 10) e.drum(t, 240, 180, 0.35, 0.16, bus, 1.35);
      if (b === 12 && Math.random() < 0.6) e.drum(t, 200, 150, 0.3, 0.14, bus, 0.8);
      e.noise(t, 0.05, b % 4 === 2 ? 0.07 : 0.035, bus, 8000, 0.7); // shaker
    },
  },
  canada: {
    bpm: 60, stepsPerBeat: 2, scale: CANADA,
    setup: (e, bus) => {
      const stopWind = e.wind(0.05, bus);
      let stopPad = e.pad([mtof(50), mtof(57), mtof(64), mtof(66)], 0.04, bus, "sine", 1200);
      let flip = false;
      const id = window.setInterval(() => {
        stopPad();
        flip = !flip;
        stopPad = e.pad(flip ? [mtof(47), mtof(55), mtof(62), mtof(66)] : [mtof(50), mtof(57), mtof(64), mtof(66)], 0.04, bus, "sine", 1200);
      }, 16000);
      return () => {
        stopWind();
        stopPad();
        clearInterval(id);
      };
    },
    step: (e, i, t, bus, s) => {
      if (i % 3 === 0 && Math.random() < 0.55) e.pluck(t, mtof(walk(s, CANADA)), 0.16, bus, 0.998, 0.2);
      if (i % 40 === 30) {
        // loon call
        e.flute(t, mtof(69), 1.4, 0.05, bus);
        e.flute(t + 1.2, mtof(76), 2.2, 0.05, bus);
      }
    },
  },
  egypt: {
    bpm: 92, stepsPerBeat: 2, scale: EGYPT,
    setup: (e, bus) => e.pad([mtof(38), mtof(45), mtof(50)], 0.035, bus, "sawtooth", 420),
    step: (e, i, t, bus, s) => {
      const b = i % 8; // maqsum: D T . T D . T .
      if (b === 0 || b === 4) e.drum(t, 140, 70, 0.4, 0.3, bus);
      if (b === 1 || b === 3 || b === 6) e.noise(t, 0.08, 0.12, bus, 2600, 2.5);
      if (Math.random() < 0.6) {
        const n = walk(s, EGYPT);
        if (Math.random() < 0.25) e.pluck(t, mtof(n + 1), 0.12, bus, 0.996, 0.6);
        e.pluck(t + (Math.random() < 0.25 ? 0.06 : 0), mtof(n), 0.2, bus, 0.996, 0.6);
      }
    },
  },
  india: {
    bpm: 70, stepsPerBeat: 2, scale: INDIA,
    step: (e, i, t, bus, s) => {
      // tanpura cycle: Pa Sa' Sa' Sa
      const tan = [55, 60, 60, 48][Math.floor(i / 2) % 4];
      if (i % 2 === 0) e.pluck(t, mtof(tan), 0.11, bus, 0.9993, 0.15);
      // sitar with meend (glide) up to the next note
      if (i % 2 === 1 && Math.random() < 0.5) {
        const n = walk(s, INDIA);
        const slide = Math.random() < 0.35 ? mtof(n + 2) : undefined;
        e.pluck(t, mtof(n + 12), 0.16, bus, 0.997, 0.85, slide ? slide * 2 : undefined);
      }
      const b = i % 16; // tabla-ish
      if (b === 0 || b === 6 || b === 10) e.drum(t, 160, 90, 0.4, 0.22, bus, 1.2);
      if (b === 3 || b === 8 || b === 13) e.drum(t, 820, 640, 0.12, 0.1, bus);
    },
  },
  "region-americas": {
    bpm: 84, stepsPerBeat: 2, scale: AMERICAS,
    step: (e, i, t, bus, s) => {
      if (Math.random() < 0.6) e.pluck(t, mtof(walk(s, AMERICAS) - 12), 0.18, bus, 0.997, 0.4);
      if (i % 8 === 0) e.drum(t, 110, 60, 0.4, 0.2, bus);
      if (i % 4 === 2) e.noise(t, 0.06, 0.04, bus, 7000);
    },
  },
  "region-oceania": {
    bpm: 72, stepsPerBeat: 2, scale: OCEANIA,
    setup: (e, bus) => e.wind(0.07, bus),
    step: (e, i, t, bus, s) => {
      if (Math.random() < 0.55) e.kalimba(t, mtof(walk(s, OCEANIA)), 0.12, bus);
      if (i % 16 === 0) e.bell(t, mtof(55), 0.04, bus, 5);
    },
  },
};
// ---------- regional families ----------
const MAJ_PENTA = [60, 62, 64, 67, 69, 72, 74, 76];
const MIN_PENTA = [57, 60, 62, 64, 67, 69, 72, 74];
const PELOG = [60, 61, 63, 67, 68, 72, 73, 75];
const DORIAN = [62, 64, 65, 67, 69, 71, 72, 74];
const PHRYG_DOM = [64, 65, 68, 69, 71, 72, 74, 76];
const HARM_MIN = [57, 59, 60, 62, 64, 65, 68, 69, 71];
const AEOLIAN = [57, 59, 60, 62, 64, 65, 67, 69, 72];
const IONIAN = [60, 62, 64, 65, 67, 69, 71, 72, 74];
const MIXO = [55, 57, 59, 60, 62, 64, 65, 67, 69];

VOICES.eastasia = {
  bpm: 70, stepsPerBeat: 2, scale: MAJ_PENTA,
  setup: (e, bus) => e.pad([mtof(48), mtof(55)], 0.035, bus, "triangle", 600),
  step: (e, i, t, bus, s) => {
    if (i % 2 === 0 && Math.random() < 0.6) e.pluck(t, mtof(walk(s, MAJ_PENTA)), 0.2, bus, 0.997, 0.55);
    if (i % 16 === 0) e.bell(t, mtof(48), 0.06, bus, 5);
    if (i % 24 === 12) e.flute(t, mtof(pick([72, 74, 76, 79])), 2.2, 0.05, bus);
  },
};
VOICES.seasia = {
  bpm: 78, stepsPerBeat: 2, scale: PELOG,
  step: (e, i, t, bus, s) => {
    // gamelan: interlocking metallophones over a gong cycle
    if (Math.random() < 0.75) e.bell(t, mtof(walk(s, PELOG)), 0.05, bus, 1.6);
    if (i % 2 === 1 && Math.random() < 0.5) e.bell(t, mtof(walk(s, PELOG, "b") + 12), 0.03, bus, 1.2);
    if (i % 16 === 0) e.bell(t, mtof(36), 0.12, bus, 6);
    if (i % 8 === 4) e.drum(t, 120, 80, 0.4, 0.12, bus);
  },
};
VOICES.southasia = VOICES.india;
VOICES.mena = VOICES.egypt;
VOICES.westafrica = VOICES.nigeria;
VOICES.centralafrica = {
  bpm: 118, stepsPerBeat: 4, scale: IONIAN,
  step: (e, i, t, bus, s) => {
    const b = i % 16;
    // soukous-style bright guitar runs
    if (b % 2 === 0 && Math.random() < 0.8) e.pluck(t, mtof(walk(s, IONIAN) + 12), 0.1, bus, 0.993, 0.9);
    if (b === 0 || b === 10) e.drum(t, 110, 55, 0.4, 0.26, bus);
    if (b === 4 || b === 12) e.noise(t, 0.08, 0.1, bus, 2200, 1.2);
    e.noise(t, 0.04, 0.03, bus, 9000, 0.7);
  },
};
VOICES.eastafrica = {
  bpm: 100, stepsPerBeat: 4, scale: MAJ_PENTA,
  step: (e, i, t, bus, s) => {
    const b = i % 16;
    if ([0, 2, 5, 7, 10, 13].includes(b)) e.kalimba(t, mtof(walk(s, MAJ_PENTA)), 0.11, bus);
    if (b === 0 || b === 8) e.drum(t, 150, 70, 0.45, 0.24, bus);
    if (b === 6 || b === 14) e.drum(t, 260, 200, 0.18, 0.1, bus);
    e.noise(t, 0.05, b % 2 ? 0.03 : 0.05, bus, 7500, 0.7);
  },
};
VOICES.southafrica = {
  bpm: 96, stepsPerBeat: 4, scale: IONIAN,
  step: (e, i, t, bus, s) => {
    const b = i % 16;
    // marimba voices in thirds
    if ([0, 3, 6, 8, 11, 14].includes(b)) {
      const n = walk(s, IONIAN);
      e.kalimba(t, mtof(n - 12), 0.13, bus);
      if (Math.random() < 0.5) e.kalimba(t, mtof(n - 8), 0.08, bus);
    }
    if (b === 0 || b === 8) e.drum(t, 90, 45, 0.5, 0.3, bus);
    e.noise(t, 0.05, 0.04, bus, 6000, 0.7);
  },
};
VOICES.centralasia = {
  bpm: 112, stepsPerBeat: 4, scale: DORIAN,
  setup: (e, bus) => e.pad([mtof(38), mtof(45)], 0.03, bus, "sawtooth", 380),
  step: (e, i, t, bus, s) => {
    const b = i % 16;
    // dombra: galloping two-string strums
    if ([0, 2, 3, 4, 6, 7, 8, 10, 11, 12, 14, 15].includes(b) && Math.random() < 0.85) e.pluck(t, mtof(walk(s, DORIAN)), 0.1, bus, 0.992, 0.7);
    if (b === 0 || b === 8) e.drum(t, 130, 65, 0.4, 0.22, bus);
  },
};
VOICES["europe-west"] = {
  bpm: 76, stepsPerBeat: 2, scale: IONIAN,
  setup: (e, bus) => e.pad([mtof(48), mtof(55), mtof(64)], 0.035, bus, "sine", 900),
  step: (e, i, t, bus, s) => {
    if (Math.random() < 0.6) e.pluck(t, mtof(walk(s, IONIAN)), 0.14, bus, 0.998, 0.25);
    if (i % 8 === 0) e.pluck(t, mtof(IONIAN[0] - 12), 0.12, bus, 0.998, 0.2);
  },
};
VOICES["europe-north"] = {
  bpm: 60, stepsPerBeat: 2, scale: AEOLIAN,
  setup: (e, bus) => {
    const w = e.wind(0.05, bus);
    const p = e.pad([mtof(45), mtof(52), mtof(60)], 0.035, bus, "sine", 700);
    return () => { w(); p(); };
  },
  step: (e, i, t, bus, s) => {
    if (i % 3 === 0 && Math.random() < 0.6) e.bell(t, mtof(walk(s, AEOLIAN) + 12), 0.05, bus, 4);
  },
};
VOICES["europe-south"] = {
  bpm: 104, stepsPerBeat: 2, scale: PHRYG_DOM,
  step: (e, i, t, bus, s) => {
    // flamenco-ish guitar with palmas
    if (Math.random() < 0.7) e.pluck(t, mtof(walk(s, PHRYG_DOM) - 12), 0.16, bus, 0.995, 0.75);
    const b = i % 12;
    if ([2, 5, 7, 9, 11].includes(b)) e.noise(t, 0.05, 0.09, bus, 2500, 1.5);
    if (b === 0) e.pluck(t, mtof(52 - 12), 0.18, bus, 0.997, 0.6);
  },
};
VOICES["europe-east"] = {
  bpm: 92, stepsPerBeat: 2, scale: HARM_MIN,
  setup: (e, bus) => e.pad([mtof(45), mtof(52), mtof(57)], 0.03, bus, "sawtooth", 1000),
  step: (e, i, t, bus, s) => {
    if (Math.random() < 0.65) e.pluck(t, mtof(walk(s, HARM_MIN)), 0.14, bus, 0.996, 0.6);
    if (i % 4 === 0) e.drum(t, 100, 55, 0.35, 0.18, bus);
    if (i % 4 === 2) e.noise(t, 0.06, 0.05, bus, 5000);
  },
};
VOICES["americas-north"] = VOICES.canada;
VOICES.latin = VOICES["region-americas"];
VOICES.caribbean = {
  bpm: 112, stepsPerBeat: 4, scale: MIXO,
  step: (e, i, t, bus, s) => {
    const b = i % 16;
    // steel pan
    if ([0, 3, 6, 8, 10, 12, 14].includes(b) && Math.random() < 0.85) e.bell(t, mtof(walk(s, MIXO) + 12), 0.045, bus, 0.9);
    if (b === 0 || b === 7 || b === 10) e.drum(t, 100, 50, 0.35, 0.24, bus);
    e.noise(t, 0.04, b % 4 === 2 ? 0.06 : 0.03, bus, 8000);
  },
};
VOICES.andes = {
  bpm: 88, stepsPerBeat: 2, scale: MIN_PENTA,
  step: (e, i, t, bus, s) => {
    if (i % 4 === 0 && Math.random() < 0.7) e.flute(t, mtof(walk(s, MIN_PENTA) + 12), 1.2, 0.05, bus);
    if (i % 2 === 1) e.pluck(t, mtof(walk(s, MIN_PENTA, "c") + 12), 0.08, bus, 0.993, 0.9); // charango
    if (i % 8 === 0) e.drum(t, 90, 50, 0.5, 0.22, bus);
  },
};
VOICES.oceania = VOICES["region-oceania"];
VOICES.polar = {
  bpm: 48, stepsPerBeat: 2, scale: AEOLIAN,
  setup: (e, bus) => e.wind(0.08, bus),
  step: (e, i, t, bus, s) => {
    if (i % 4 === 0 && Math.random() < 0.5) e.bell(t, mtof(walk(s, AEOLIAN) + 12), 0.04, bus, 6);
  },
};

VOICES["region-africa"] = { ...VOICES.nigeria, bpm: 96 };
VOICES["region-europe"] = VOICES.canada;
VOICES["region-asia"] = { ...VOICES.japan, scale: [62, 64, 66, 69, 71, 74, 76] };
