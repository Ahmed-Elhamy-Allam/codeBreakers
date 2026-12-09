import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isNearMiss } from '@/stores/gameStore';
import type { GuessResult } from '@/types/game';

/** Minimal Web Audio fake that records the nodes a sound builds. */
class FakeParam {
  value = 0;
  setValueAtTime = vi.fn(() => this);
  linearRampToValueAtTime = vi.fn(() => this);
  exponentialRampToValueAtTime = vi.fn((v: number) => {
    if (!(v > 0)) throw new RangeError('exponential ramp needs a positive value');
    return this;
  });
}
class FakeNode {
  connect = vi.fn();
  gain = new FakeParam();
  frequency = new FakeParam();
  detune = new FakeParam();
  Q = new FakeParam();
  delayTime = new FakeParam();
  threshold = new FakeParam();
  knee = new FakeParam();
  ratio = new FakeParam();
  attack = new FakeParam();
  release = new FakeParam();
  type = '';
  buffer: unknown = null;
  start = vi.fn();
  stop = vi.fn();
}
/** Voices created (oscillators + noise sources). */
const created = { oscillators: 0 };
class FakeAudioContext {
  currentTime = 0;
  sampleRate = 8000;
  destination = new FakeNode();
  resume = vi.fn(async () => undefined);
  createGain = () => new FakeNode();
  createOscillator = () => {
    created.oscillators++;
    return new FakeNode();
  };
  createBiquadFilter = () => new FakeNode();
  createDelay = () => new FakeNode();
  createDynamicsCompressor = () => new FakeNode();
  createBufferSource = () => {
    created.oscillators++; // count noise voices too
    return new FakeNode();
  };
  createBuffer = (_c: number, len: number) => ({ getChannelData: () => new Float32Array(len) });
}

const ALL = [
  'key', 'click', 'submit', 'lockIn', 'wrong', 'close', 'win', 'teamSolved', 'rivalSolved', 'lose',
  'victory', 'defeat', 'hint', 'boost', 'powerup', 'sabotage', 'hit', 'alarm', 'tick', 'countdown', 'go', 'whoosh',
  'emote', 'freeze', 'shield', 'streak', 'steal',
] as const;

describe('SoundService', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal('AudioContext', FakeAudioContext);
    created.oscillators = 0;
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each(ALL)('"%s" synthesizes without errors', async (name) => {
    const { sound } = await import('@/services/SoundService');
    sound.init();
    expect(() => sound.play(name)).not.toThrow();
    expect(created.oscillators).toBeGreaterThan(0);
  });

  it('is silent when muted', async () => {
    const { sound } = await import('@/services/SoundService');
    sound.init();
    sound.setMuted(true);
    sound.play('victory');
    expect(created.oscillators).toBe(0);
    sound.setMuted(false);
  });

  it('drops rapid repeats of the same sound', async () => {
    const { sound } = await import('@/services/SoundService');
    sound.init();
    sound.play('click');
    const after1 = created.oscillators;
    sound.play('click');
    expect(created.oscillators).toBe(after1);
  });

  it('stays silent (no throw) without Web Audio', async () => {
    vi.unstubAllGlobals();
    vi.stubGlobal('AudioContext', undefined);
    const { sound } = await import('@/services/SoundService');
    expect(() => sound.play('win')).not.toThrow();
  });
});

describe('isNearMiss', () => {
  const r = (guess: number[], correctCount: number, presentCount: number, solved = false) =>
    ({ guess, correctCount, presentCount, solved }) as GuessResult;
  it('one digit off or all digits present counts as close', () => {
    expect(isNearMiss(r([1, 2, 3, 4], 3, 0))).toBe(true);
    expect(isNearMiss(r([1, 2, 3, 4], 0, 4))).toBe(true);
    expect(isNearMiss(r([1, 2, 3, 4], 1, 1))).toBe(false);
    expect(isNearMiss(r([1, 2, 3, 4], 4, 0, true))).toBe(false);
  });
});
