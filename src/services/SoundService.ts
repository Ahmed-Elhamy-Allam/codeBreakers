/**
 * Arcade sound engine: every effect is synthesized with the Web Audio API
 * (no audio files), plus the looping home-screen music track.
 *
 * Signal chain:  voices → bus → [dry + echo send] → compressor → master → out
 *  - "fat" voices stack detuned oscillators for a chunky chiptune sound
 *  - a short feedback echo gives wins and power-ups some space
 *  - a compressor keeps stacked sounds punchy without clipping
 */

type SoundName =
  | 'key'
  | 'click'
  | 'submit'
  | 'lockIn'
  | 'wrong'
  | 'close'
  | 'win'
  | 'teamSolved'
  | 'rivalSolved'
  | 'lose'
  | 'victory'
  | 'defeat'
  | 'hint'
  | 'boost'
  | 'powerup'
  | 'sabotage'
  | 'hit'
  | 'alarm'
  | 'tick'
  | 'countdown'
  | 'go'
  | 'whoosh'
  | 'emote'
  | 'freeze'
  | 'shield'
  | 'streak'
  | 'steal';

export interface SoundPlayer {
  play(name: SoundName): void;
}

export type { SoundName };

/** Note name → frequency (A4 = 440). */
const NOTE: Record<string, number> = {};
['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'].forEach((n, i) => {
  for (let oct = 1; oct <= 8; oct++) NOTE[`${n}${oct}`] = 440 * Math.pow(2, (i - 9) / 12 + (oct - 4));
});
const n = (name: string): number => NOTE[name];

interface ToneOpts {
  freq: number;
  type?: OscillatorType;
  /** Seconds from now. */
  start?: number;
  duration: number;
  gain?: number;
  /** Glide to this frequency over the note. */
  sweepTo?: number;
  attack?: number;
  /** Extra detuned copies (cents apart) for a fatter sound. */
  unison?: number;
  detune?: number;
  /** Low-pass cutoff, optionally swept. */
  filter?: number;
  filterTo?: number;
  /** Vibrato depth in Hz. */
  vibrato?: number;
  /** Echo send amount 0-1. */
  echo?: number;
}

class SoundServiceImpl implements SoundPlayer {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private bus: GainNode | null = null;
  private echoSend: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private _muted = false;
  private _volume = 0.6;
  private music: HTMLAudioElement | null = null;
  /** Last time each sound played, to stop rapid repeats from stacking. */
  private lastPlayed: Partial<Record<SoundName, number>> = {};

  private resumeMusic = (): void => {
    if (this.music && !this._muted && this.music.paused) {
      // Autoplay may be blocked until a click or key press; retry on interaction.
      void this.music.play().catch(() => {});
    }
  };

  startMusic(src: string): void {
    this.stopMusic();
    if (typeof Audio === 'undefined') return;
    this.music = new Audio(src);
    this.music.loop = true;
    this.music.volume = this._volume * 0.7;
    this.music.muted = this._muted;
    window.addEventListener('click', this.resumeMusic);
    window.addEventListener('keydown', this.resumeMusic);
    this.resumeMusic();
  }

  stopMusic(): void {
    window.removeEventListener('click', this.resumeMusic);
    window.removeEventListener('keydown', this.resumeMusic);
    if (this.music) {
      this.music.pause();
      this.music.removeAttribute('src');
      this.music.load();
      this.music = null;
    }
  }

  get muted(): boolean {
    return this._muted;
  }

  get volume(): number {
    return this._volume;
  }

  /** Must be called from a user gesture to unlock audio on browsers. */
  init(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    if (typeof window === 'undefined') return;
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    // No Web Audio (tests, very old browsers): stay silent instead of throwing.
    if (!Ctor) return;
    try {
      this.ctx = new Ctor();
    } catch {
      return;
    }
    const ctx = this.ctx;

    this.master = ctx.createGain();
    this.master.gain.value = this._muted ? 0 : this._volume;
    this.master.connect(ctx.destination);

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18;
    comp.knee.value = 12;
    comp.ratio.value = 4;
    comp.attack.value = 0.003;
    comp.release.value = 0.15;
    comp.connect(this.master);

    this.bus = ctx.createGain();
    this.bus.connect(comp);

    // Echo: bus-independent send → delay ⟲ feedback → filter → compressor.
    this.echoSend = ctx.createGain();
    const delay = ctx.createDelay(1);
    delay.delayTime.value = 0.16;
    const feedback = ctx.createGain();
    feedback.gain.value = 0.32;
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 3200;
    this.echoSend.connect(delay);
    delay.connect(tone);
    tone.connect(feedback);
    feedback.connect(delay);
    tone.connect(comp);

    // One shared second of white noise, reused by every noise burst.
    this.noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }

  setMuted(muted: boolean): void {
    this._muted = muted;
    if (this.music) this.music.muted = muted;
    if (!muted) this.resumeMusic();
    if (this.master) this.master.gain.value = muted ? 0 : this._volume;
  }

  toggleMute(): boolean {
    this.setMuted(!this._muted);
    return this._muted;
  }

  setVolume(v: number): void {
    this._volume = Math.max(0, Math.min(1, v));
    if (this.music) this.music.volume = this._volume * 0.7;
    if (this.master && !this._muted) this.master.gain.value = this._volume;
  }

  // ------------------------------------------------------------------
  // Synth voices
  // ------------------------------------------------------------------

  private now(): number {
    return this.ctx!.currentTime;
  }

  private tone(o: ToneOpts): void {
    const ctx = this.ctx;
    if (!ctx || !this.bus || !this.echoSend) return;
    const {
      freq,
      type = 'square',
      duration,
      gain = 0.25,
      sweepTo,
      attack = 0.005,
      unison = 0,
      detune = 12,
      filter,
      filterTo,
      vibrato,
      echo = 0,
    } = o;
    const t = this.now() + (o.start ?? 0);
    const end = t + duration;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(gain, t + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, end);

    let out: AudioNode = env;
    if (filter) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.Q.value = 6;
      lp.frequency.setValueAtTime(filter, t);
      if (filterTo) lp.frequency.exponentialRampToValueAtTime(filterTo, end);
      env.connect(lp);
      out = lp;
    }
    out.connect(this.bus);
    if (echo > 0) {
      const send = ctx.createGain();
      send.gain.value = echo;
      out.connect(send);
      send.connect(this.echoSend);
    }

    let lfo: OscillatorNode | null = null;
    let lfoGain: GainNode | null = null;
    if (vibrato) {
      lfo = ctx.createOscillator();
      lfo.frequency.value = 7;
      lfoGain = ctx.createGain();
      lfoGain.gain.value = vibrato;
      lfo.connect(lfoGain);
      lfo.start(t);
      lfo.stop(end + 0.05);
    }

    const voices = unison * 2 + 1;
    for (let v = 0; v < voices; v++) {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.detune.value = (v - unison) * detune;
      osc.frequency.setValueAtTime(freq, t);
      if (sweepTo != null) osc.frequency.exponentialRampToValueAtTime(Math.max(20, sweepTo), end);
      if (lfoGain) lfoGain.connect(osc.frequency);
      const vg = ctx.createGain();
      vg.gain.value = 1 / Math.sqrt(voices);
      osc.connect(vg);
      vg.connect(env);
      osc.start(t);
      osc.stop(end + 0.05);
    }
  }

  private noise(o: {
    duration: number;
    gain?: number;
    start?: number;
    type?: BiquadFilterType;
    freq?: number;
    freqTo?: number;
    q?: number;
    echo?: number;
  }): void {
    const ctx = this.ctx;
    if (!ctx || !this.bus || !this.noiseBuf || !this.echoSend) return;
    const { duration, gain = 0.2, type = 'highpass', freq = 1000, freqTo, q = 1, echo = 0 } = o;
    const t = this.now() + (o.start ?? 0);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    if (freqTo) f.frequency.exponentialRampToValueAtTime(freqTo, t + duration);
    const env = ctx.createGain();
    env.gain.setValueAtTime(gain, t);
    env.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    src.connect(f);
    f.connect(env);
    env.connect(this.bus);
    if (echo > 0) {
      const send = ctx.createGain();
      send.gain.value = echo;
      env.connect(send);
      send.connect(this.echoSend);
    }
    src.start(t, Math.random() * 0.5);
    src.stop(t + duration + 0.02);
  }

  /** Punchy kick drum: pitch-dropping sine. */
  private kick(start = 0, gain = 0.6): void {
    this.tone({ freq: 160, sweepTo: 40, type: 'sine', duration: 0.22, gain, start, attack: 0.002 });
  }

  /** Snare/clap: filtered noise burst + body tone. */
  private snare(start = 0, gain = 0.3): void {
    this.noise({ duration: 0.16, gain, start, type: 'bandpass', freq: 1800, q: 0.8 });
    this.tone({ freq: 220, sweepTo: 140, type: 'triangle', duration: 0.08, gain: gain * 0.6, start });
  }

  /** Bright chiptune arpeggio over the given notes, starting at `offset`. */
  private arp(notes: string[], step: number, opts: Partial<Omit<ToneOpts, 'start'>> = {}, offset = 0): void {
    notes.forEach((name, i) =>
      this.tone({ freq: n(name), type: 'square', duration: step * 1.6, gain: 0.16, unison: 1, detune: 8, filter: 5000, echo: 0.25, ...opts, start: offset + i * step }),
    );
  }

  /** Several notes at once. */
  private chord(notes: string[], opts: Partial<ToneOpts> & { duration: number }): void {
    notes.forEach((name) => this.tone({ freq: n(name), ...opts }));
  }

  // ------------------------------------------------------------------
  // Sounds
  // ------------------------------------------------------------------

  play(name: SoundName): void {
    if (!this.ctx) this.init();
    if (!this.ctx || this._muted) return;
    void this.ctx.resume();

    // Rapid repeats (e.g. several notifications at once) shouldn't stack
    // into a wall of noise.
    const nowMs = performance.now();
    const minGap = name === 'key' ? 25 : 70;
    if (nowMs - (this.lastPlayed[name] ?? 0) < minGap) return;
    this.lastPlayed[name] = nowMs;

    switch (name) {
      case 'key': {
        // Clicky mechanical key with a tiny random pitch so typing feels alive.
        const f = 1400 + Math.random() * 500;
        this.noise({ duration: 0.025, gain: 0.12, freq: 4000 });
        this.tone({ freq: f, type: 'square', duration: 0.035, gain: 0.07, filter: 3000 });
        this.tone({ freq: 140, sweepTo: 90, type: 'sine', duration: 0.05, gain: 0.18 });
        break;
      }
      case 'click':
        this.tone({ freq: n('E6'), sweepTo: n('A6'), type: 'square', duration: 0.05, gain: 0.1, filter: 4000 });
        this.tone({ freq: n('E5'), type: 'triangle', duration: 0.06, gain: 0.12 });
        break;
      case 'whoosh':
        this.noise({ duration: 0.35, gain: 0.18, type: 'bandpass', freq: 400, freqTo: 4000, q: 2 });
        break;
      case 'submit':
        // Laser "fire": fast downward zap + noise tail.
        this.tone({ freq: 1600, sweepTo: 300, type: 'sawtooth', duration: 0.14, gain: 0.14, unison: 1, filter: 6000, filterTo: 800 });
        this.noise({ duration: 0.12, gain: 0.08, type: 'highpass', freq: 3000 });
        break;
      case 'lockIn':
        // Vault tumbler: rising blip + metallic double clank.
        this.tone({ freq: n('C5'), sweepTo: n('C6'), type: 'square', duration: 0.1, gain: 0.16 });
        this.tone({ freq: n('G6'), type: 'square', duration: 0.07, gain: 0.14, start: 0.09, echo: 0.3 });
        this.tone({ freq: n('C7'), type: 'triangle', duration: 0.18, gain: 0.12, start: 0.14, echo: 0.4 });
        this.noise({ duration: 0.05, gain: 0.12, freq: 5000, start: 0.09 });
        break;
      case 'wrong':
        // Game-show buzzer: two detuned saws through a closing filter.
        this.tone({ freq: n('D3'), type: 'sawtooth', duration: 0.35, gain: 0.22, unison: 2, detune: 25, filter: 2400, filterTo: 300 });
        this.tone({ freq: n('A2'), type: 'square', duration: 0.35, gain: 0.12, filter: 1200, filterTo: 200 });
        break;
      case 'close':
        // Near miss: "ooh!" — a hopeful rising pair with vibrato.
        this.tone({ freq: n('A4'), type: 'triangle', duration: 0.16, gain: 0.2, vibrato: 6 });
        this.tone({ freq: n('D5'), type: 'square', duration: 0.3, gain: 0.14, start: 0.12, vibrato: 10, filter: 3000, echo: 0.3 });
        break;
      case 'hint':
        // Magic sparkle: quick high arpeggio with shimmer.
        this.arp(['E6', 'G#6', 'B6', 'E7'], 0.045, { type: 'triangle', gain: 0.12, echo: 0.45 });
        this.noise({ duration: 0.4, gain: 0.05, freq: 7000, start: 0.05, echo: 0.3 });
        break;
      case 'win':
        // You cracked it: drum hit + major arpeggio + sustained chord.
        this.kick(0, 0.5);
        this.snare(0.0, 0.18);
        this.arp(['C5', 'E5', 'G5', 'C6', 'E6', 'G6'], 0.06);
        this.chord(['C5', 'E5', 'G5', 'C6'], { duration: 0.9, type: 'sawtooth', gain: 0.06, start: 0.36, attack: 0.02, filter: 2500, filterTo: 900, unison: 1, echo: 0.35 });
        this.noise({ duration: 0.6, gain: 0.06, freq: 8000, start: 0.36, echo: 0.3 });
        break;
      case 'teamSolved':
        // Teammate scored: bright "ding-ding!".
        this.tone({ freq: n('A5'), type: 'square', duration: 0.12, gain: 0.14, filter: 5000, echo: 0.3 });
        this.tone({ freq: n('E6'), type: 'square', duration: 0.3, gain: 0.14, start: 0.1, filter: 5000, echo: 0.4 });
        break;
      case 'rivalSolved':
        // Rival scored: tense minor sting.
        this.chord(['A3', 'C4', 'E4'], { duration: 0.18, type: 'sawtooth', gain: 0.08, unison: 1, filter: 1800 });
        this.chord(['G#3', 'B3', 'E4'], { duration: 0.4, type: 'sawtooth', gain: 0.08, start: 0.16, unison: 1, filter: 1800, filterTo: 500 });
        break;
      case 'lose':
        // Out of time/tries: descending "wah-wah" with a sad wobble.
        ['G4', 'F#4', 'F4', 'E4'].forEach((note, i) =>
          this.tone({ freq: n(note), sweepTo: i === 3 ? n('D4') : undefined, type: 'sawtooth', duration: i === 3 ? 0.7 : 0.25, gain: 0.16, start: i * 0.26, vibrato: i === 3 ? 8 : 3, filter: 1600, unison: 1 }),
        );
        break;
      case 'victory': {
        // Final fanfare: drum roll into a triumphant progression.
        for (let i = 0; i < 8; i++) this.snare(i * 0.05, 0.08 + i * 0.015);
        this.kick(0.42, 0.6);
        const prog: [string[], number][] = [
          [['C4', 'E4', 'G4', 'C5'], 0.42],
          [['F4', 'A4', 'C5', 'F5'], 0.72],
          [['G4', 'B4', 'D5', 'G5'], 1.02],
          [['C5', 'E5', 'G5', 'C6'], 1.32],
        ];
        prog.forEach(([notes, at], i) =>
          this.chord(notes, { duration: i === 3 ? 1.4 : 0.32, type: 'sawtooth', gain: 0.07, start: at, attack: 0.01, unison: 1, filter: 4000, echo: 0.3 }),
        );
        [0.72, 1.02, 1.32].forEach((t) => this.kick(t, 0.45));
        this.arp(['C6', 'E6', 'G6', 'C7', 'G6', 'C7'], 0.07, {}, 1.32);
        this.noise({ duration: 1.2, gain: 0.07, freq: 9000, start: 1.32, echo: 0.4 });
        break;
      }
      case 'defeat':
        // Game over (lost): slow minor fall.
        this.chord(['A3', 'C4', 'E4'], { duration: 0.5, type: 'triangle', gain: 0.1 });
        this.chord(['F3', 'A3', 'C4'], { duration: 0.5, type: 'triangle', gain: 0.1, start: 0.45 });
        this.chord(['E3', 'G#3', 'B3'], { duration: 1.1, type: 'sawtooth', gain: 0.07, start: 0.9, filter: 1500, filterTo: 300, vibrato: 4 });
        break;
      case 'boost':
      case 'powerup':
        // Power-up: rising sweep + sparkle arp + sub thump.
        this.kick(0, 0.4);
        this.tone({ freq: 200, sweepTo: 2400, type: 'sawtooth', duration: 0.4, gain: 0.12, unison: 2, detune: 15, filter: 800, filterTo: 8000 });
        this.arp(['G5', 'C6', 'E6', 'G6', 'C7'], 0.05, {}, 0.3);
        break;
      case 'sabotage':
        // You attacked: laser barrage + explosion.
        [0, 0.08, 0.16].forEach((t) =>
          this.tone({ freq: 2200, sweepTo: 200, type: 'square', duration: 0.1, gain: 0.12, start: t, filter: 5000 }),
        );
        this.kick(0.24, 0.7);
        this.noise({ duration: 0.6, gain: 0.3, type: 'lowpass', freq: 3000, freqTo: 120, start: 0.24, echo: 0.2 });
        break;
      case 'hit':
        // You got attacked: glitchy crunch + low impact + falling alarm.
        this.kick(0, 0.7);
        this.noise({ duration: 0.4, gain: 0.32, type: 'lowpass', freq: 2500, freqTo: 100 });
        for (let i = 0; i < 6; i++) {
          this.tone({ freq: 200 + Math.random() * 900, type: 'square', duration: 0.035, gain: 0.08, start: 0.05 + i * 0.04 });
        }
        this.tone({ freq: n('E5'), sweepTo: n('E3'), type: 'sawtooth', duration: 0.5, gain: 0.12, start: 0.1, unison: 1, filter: 2500, filterTo: 400 });
        break;
      case 'alarm':
        // Danger: siren sweep twice.
        [0, 0.32].forEach((t) =>
          this.tone({ freq: 600, sweepTo: 1200, type: 'square', duration: 0.28, gain: 0.12, start: t, unison: 1, filter: 3500 }),
        );
        break;
      case 'tick':
        // Last seconds: clock tick + heartbeat thump.
        this.tone({ freq: 2200, type: 'square', duration: 0.025, gain: 0.08, filter: 6000 });
        this.kick(0, 0.35);
        break;
      case 'countdown':
        // 3-2-1 beeps with a drum.
        this.kick(0, 0.4);
        this.tone({ freq: n('A5'), type: 'square', duration: 0.16, gain: 0.14, unison: 1, filter: 4000, echo: 0.2 });
        break;
      case 'go':
        // GO!: octave-up blast + crash.
        this.kick(0, 0.7);
        this.chord(['A5', 'C#6', 'E6', 'A6'], { duration: 0.6, type: 'square', gain: 0.07, unison: 1, filter: 6000, filterTo: 1500, echo: 0.35 });
        this.noise({ duration: 0.8, gain: 0.16, freq: 6000, echo: 0.3 });
        break;
      case 'emote':
        // Bubbly "bloop" for a flying reaction.
        this.tone({ freq: n('C5'), sweepTo: n('G5'), type: 'sine', duration: 0.12, gain: 0.18 });
        this.tone({ freq: n('G5'), sweepTo: n('C6'), type: 'triangle', duration: 0.1, gain: 0.1, start: 0.06 });
        break;
      case 'freeze':
        // Ice crackle: glassy descending shimmer + crunchy noise.
        this.arp(['B7', 'F#7', 'D7', 'B6', 'F#6'], 0.04, { type: 'sine', gain: 0.1, echo: 0.4 });
        this.noise({ duration: 0.5, gain: 0.12, type: 'highpass', freq: 6000, echo: 0.3 });
        this.tone({ freq: n('B3'), type: 'triangle', duration: 0.6, gain: 0.1, vibrato: 4 });
        break;
      case 'shield':
        // Force field: rising hum that locks with a bright clang.
        this.tone({ freq: n('C3'), sweepTo: n('C4'), type: 'sawtooth', duration: 0.3, gain: 0.12, unison: 2, filter: 900, filterTo: 3000 });
        this.chord(['C5', 'G5', 'C6'], { duration: 0.45, type: 'square', gain: 0.06, start: 0.26, filter: 5000, echo: 0.4 });
        break;
      case 'streak':
        // On fire: fast whoosh up into a sizzling power chord.
        this.noise({ duration: 0.25, gain: 0.12, type: 'bandpass', freq: 600, freqTo: 5000, q: 3 });
        this.arp(['E5', 'G#5', 'B5', 'E6'], 0.035, { type: 'square', gain: 0.09, filter: 5000 }, 0.1);
        this.chord(['E4', 'B4', 'E5'], { duration: 0.4, type: 'sawtooth', gain: 0.07, start: 0.24, unison: 1, filter: 3000, filterTo: 900 });
        break;
      case 'steal':
        // Sneaky swipe: tip-toe blips then a cash "cha-ching".
        this.tone({ freq: n('E5'), type: 'square', duration: 0.05, gain: 0.1, filter: 2500 });
        this.tone({ freq: n('D#5'), type: 'square', duration: 0.05, gain: 0.1, start: 0.09, filter: 2500 });
        this.noise({ duration: 0.2, gain: 0.14, type: 'bandpass', freq: 3000, freqTo: 600, q: 2, start: 0.18 });
        this.chord(['E6', 'G#6', 'B6'], { duration: 0.35, type: 'triangle', gain: 0.1, start: 0.32, echo: 0.35 });
        break;
    }
  }
}

export const sound = new SoundServiceImpl();
