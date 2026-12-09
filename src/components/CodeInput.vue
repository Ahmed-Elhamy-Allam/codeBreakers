<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { sound } from '@/services/SoundService';

const props = defineProps<{
  length: number;
  lockedPositions: number[];
  /** Locked digit values keyed by position (from earlier greens). */
  lockedValues: Record<number, number>;
  disabled: boolean;
  /** A guess is on its way to the server. */
  busy?: boolean;
  /** Keypad Scramble: a seed while scrambled (keys shuffled + remapped). */
  scrambleSeed?: string | null;
  /** 2+ improving guesses in a row. */
  onFire?: boolean;
}>();

/** Deterministic shuffle of 0-9 from a seed string. */
function permutation(seed: string): number[] {
  let h = 2166136261;
  for (const ch of seed) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const rand = () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
  const a = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
const perm = computed(() => (props.scrambleSeed ? permutation(props.scrambleSeed) : null));
/** Keypad order: shuffled while scrambled. */
const keypad = computed(() => perm.value ?? [1, 2, 3, 4, 5, 6, 7, 8, 9, 0]);
/** A typed digit, remapped while scrambled. */
const mapKey = (d: number): number => (perm.value ? perm.value[d] : d);

const emit = defineEmits<{
  (e: 'submit', guess: number[]): void;
}>();

const digits = ref<(number | null)[]>([]);
const inputs = ref<HTMLInputElement[]>([]);
const active = ref(0);

/**
 * A slot is locked only if we also know its digit. (After a rejoin the
 * history can be missing: a locked-but-empty slot used to be disabled AND
 * blank, so the guess could never be completed.)
 */
const isLocked = (i: number): boolean =>
  props.lockedPositions.includes(i) && props.lockedValues[i] !== undefined;

/**
 * Rebuild slots when the length or locks change, KEEPING what the player
 * already typed — a booster resize mid-typing used to wipe every digit.
 */
function buildDigits(keepTyped = true): void {
  const prev = digits.value;
  const next: (number | null)[] = [];
  for (let i = 0; i < props.length; i++) {
    if (isLocked(i)) next[i] = props.lockedValues[i];
    else next[i] = keepTyped ? (prev[i] ?? null) : null;
  }
  digits.value = next;
  if (active.value >= props.length || isLocked(active.value)) active.value = firstAvailableIndex();
}
watch(
  () => [props.length, props.lockedPositions.join(','), JSON.stringify(props.lockedValues)],
  () => buildDigits(true),
  { immediate: true },
);

const complete = computed(() => digits.value.every((d) => d !== null));
/** All digits identical (e.g. 7777) — blocked to prevent brute forcing. */
const allSame = computed(
  () => complete.value && props.length >= 2 && digits.value.every((d) => d === digits.value[0]),
);
const valid = computed(() => complete.value && !allSame.value);

function firstAvailableIndex(): number {
  for (let i = 0; i < props.length; i++) if (!isLocked(i) && digits.value[i] == null) return i;
  for (let i = 0; i < props.length; i++) if (!isLocked(i)) return i;
  return 0;
}

function focusIndex(i: number): void {
  if (i < 0 || i >= props.length) return;
  active.value = i;
  // Focus synchronously so the very next keystroke lands in the right slot
  // (fast typists used to lose every digit after the first).
  const el = inputs.value[i];
  if (el && !el.disabled) el.focus({ preventScroll: true });
  else void nextTick(() => inputs.value[i]?.focus({ preventScroll: true }));
}

function focusFirstAvailable(): void {
  focusIndex(firstAvailableIndex());
}

onMounted(() => {
  if (!props.disabled) focusFirstAvailable();
});
watch(
  () => props.disabled,
  (d) => {
    if (!d) focusFirstAvailable();
  },
);

function nextUnlocked(i: number, dir: 1 | -1): number {
  for (let j = i + dir; j >= 0 && j < props.length; j += dir) if (!isLocked(j)) return j;
  return -1;
}

function setDigit(i: number, d: number | null): void {
  if (props.disabled || isLocked(i)) return;
  digits.value[i] = d;
  if (d !== null) {
    sound.play('key');
    const n = nextUnlocked(i, 1);
    if (n >= 0) focusIndex(n);
  }
}

/** Fallback for virtual keyboards that don't send usable keydown events. */
function onInput(i: number, ev: Event): void {
  const el = ev.target as HTMLInputElement;
  const val = el.value.replace(/[^0-9]/g, '').slice(-1);
  el.value = val;
  setDigit(i, val === '' ? null : mapKey(Number(val)));
}

function backspace(i: number): void {
  if (!isLocked(i) && digits.value[i] != null) {
    digits.value[i] = null;
    return;
  }
  const p = nextUnlocked(i, -1);
  if (p >= 0) {
    digits.value[p] = null;
    focusIndex(p);
  }
}

function onKeydown(i: number, ev: KeyboardEvent): void {
  if (/^[0-9]$/.test(ev.key) && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {
    // Physical keyboards: always replace the slot's digit, filled or not.
    ev.preventDefault();
    setDigit(i, mapKey(Number(ev.key)));
    return;
  }
  switch (ev.key) {
    case 'Backspace':
      ev.preventDefault();
      backspace(i);
      break;
    case 'ArrowLeft': {
      ev.preventDefault();
      const p = nextUnlocked(i, -1);
      if (p >= 0) focusIndex(p);
      break;
    }
    case 'ArrowRight': {
      ev.preventDefault();
      const n = nextUnlocked(i, 1);
      if (n >= 0) focusIndex(n);
      break;
    }
    case 'ArrowUp':
      if (!isLocked(i)) {
        ev.preventDefault();
        digits.value[i] = ((digits.value[i] ?? -1) + 1 + 10) % 10;
        sound.play('key');
      }
      break;
    case 'ArrowDown':
      if (!isLocked(i)) {
        ev.preventDefault();
        digits.value[i] = ((digits.value[i] ?? 10) - 1 + 10) % 10;
        sound.play('key');
      }
      break;
    case 'Enter':
      ev.preventDefault();
      submit();
      break;
  }
}

/** On-screen keypad (big touch targets on phones). */
function pad(d: number): void {
  const i = isLocked(active.value) || digits.value[active.value] != null ? firstAvailableIndex() : active.value;
  if (digits.value[i] != null && complete.value) return;
  setDigit(i, d);
}

function submit(): void {
  if (!valid.value || props.disabled || props.busy) return;
  emit('submit', digits.value.map((d) => d as number));
}

defineExpose({
  reset(): void {
    buildDigits(false);
    focusFirstAvailable();
  },
  focusFirstAvailable,
  digits,
});
</script>

<template>
  <div class="flex flex-col items-center gap-5">
    <div class="flex justify-center gap-2 sm:gap-3" role="group" aria-label="Your guess">
      <input
        v-for="(d, i) in digits"
        :key="i"
        ref="inputs"
        :value="d ?? ''"
        inputmode="numeric"
        autocomplete="off"
        :aria-label="`Digit ${i + 1}${isLocked(i) ? ' (locked)' : ''}`"
        :disabled="disabled || isLocked(i)"
        class="tile h-16 w-12 cursor-pointer text-center text-4xl caret-transparent outline-none transition-all duration-150 sm:h-20 sm:w-16 sm:text-5xl"
        :class="[
          onFire && !isLocked(i) ? 'tile-fire' : '',
          isLocked(i)
            ? 'tile-correct animate-lockIn'
            : d != null
              ? 'tile-idle border-arcade-cyan -translate-y-1'
              : 'tile-idle',
          !isLocked(i) && active === i && !disabled ? 'ring-4 ring-arcade-yellow/70' : '',
        ]"
        @focus="active = i"
        @input="onInput(i, $event)"
        @keydown="onKeydown(i, $event)"
      />
    </div>

    <p v-if="scrambleSeed" class="animate-wiggle text-sm font-bold text-arcade-pink" role="status">
      🔀 SCRAMBLED! Keys are shuffled and your keyboard is remapped.
    </p>
    <p v-else-if="onFire" class="animate-pulseSoft text-sm font-bold text-arcade-yellow" role="status">
      🔥 ON FIRE — keep improving for bonus points!
    </p>

    <p v-if="allSame" class="animate-pop text-sm font-semibold text-arcade-red" role="alert">
      ⚠ All digits the same? Nope — mix it up!
    </p>

    <!-- Keypad -->
    <div class="grid w-full max-w-xs grid-cols-5 gap-2" aria-label="Keypad">
      <button
        v-for="n in keypad"
        :key="n"
        type="button"
        class="btn-ghost btn-sm h-11 px-0 font-display text-xl"
        :class="scrambleSeed ? 'border-arcade-pink text-arcade-pink' : ''"
        :disabled="disabled"
        @click="pad(n)"
      >
        {{ n }}
      </button>
    </div>
    <div class="flex w-full max-w-xs gap-2">
      <button
        type="button"
        class="btn-ghost w-20 px-0"
        :disabled="disabled"
        aria-label="Delete"
        @click="backspace(active)"
      >
        ⌫
      </button>
      <button
        type="button"
        class="btn-lime flex-1 text-xl"
        :disabled="!valid || disabled || busy"
        @click="submit"
      >
        {{ busy ? 'Checking…' : 'Crack it! ⏎' }}
      </button>
    </div>
  </div>
</template>
