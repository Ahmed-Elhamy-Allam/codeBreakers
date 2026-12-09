<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useGameStore } from '@/stores/gameStore';
import { sound } from '@/services/SoundService';
import { initialPool } from '@/game/engine';
import { formatClock, teamClass } from '@/ui/teamStyle';

const store = useGameStore();
const isTime = computed(() => store.config.mode === 'time');
const display = computed(() => (isTime.value ? formatClock(store.remaining) : `${store.remaining}`));

const R = 52;
const CIRC = 2 * Math.PI * R;
const fraction = computed(() => {
  const full = Math.max(1, initialPool(store.config));
  return Math.max(0, Math.min(1, store.remaining / full));
});
const danger = computed(() => (isTime.value ? store.remaining <= 30 : store.remaining <= 2));
const warn = computed(() => !danger.value && (isTime.value ? store.remaining <= 90 : store.remaining <= 5));
const ringColor = computed(() => (danger.value ? '#ff3d5a' : warn.value ? '#ffd23f' : '#7cff4f'));

const flash = computed(() => {
  const tid = store.localTeamId;
  return tid ? store.poolFlash[tid] : undefined;
});
const flashText = computed(() => {
  const f = flash.value;
  if (!f) return '';
  const sign = f.delta > 0 ? '+' : '−';
  return `${sign}${Math.abs(f.delta)}${isTime.value ? 's' : ''}`;
});

const bump = ref(false);
watch(flash, (f) => {
  if (f) {
    bump.value = true;
    window.setTimeout(() => (bump.value = false), 450);
  }
});
watch(danger, (d, was) => {
  if (d && !was && store.phase === 'playing') sound.play('alarm');
});
// Heartbeat ticks for the final 10 seconds of the team clock.
watch(
  () => store.remaining,
  (r, prev) => {
    const cracking = store.localBoard?.status === 'cracking' && store.countdownMs === 0;
    if (isTime.value && cracking && store.phase === 'playing' && r !== prev && r > 0 && r <= 10) {
      sound.play('tick');
    }
  },
);
</script>

<template>
  <div
    class="card relative flex items-center gap-4 px-5 py-3 transition-transform duration-200"
    :class="[teamClass(store.localTeamId), bump ? 'scale-110' : '', danger ? 'animate-heartbeat border-arcade-red' : '']"
    role="timer"
    :aria-label="`Team ${isTime ? 'time' : 'tries'} left: ${display}`"
  >
    <svg viewBox="0 0 120 120" class="h-20 w-20 -rotate-90">
      <circle cx="60" cy="60" :r="R" fill="none" stroke="#1a0f44" stroke-width="14" />
      <circle
        cx="60"
        cy="60"
        :r="R"
        fill="none"
        :stroke="ringColor"
        stroke-width="14"
        stroke-linecap="round"
        :stroke-dasharray="CIRC"
        :stroke-dashoffset="CIRC * (1 - fraction)"
        style="transition: stroke-dashoffset 0.5s linear, stroke 0.3s"
      />
    </svg>
    <div class="absolute left-5 top-3 flex h-20 w-20 items-center justify-center text-2xl">
      {{ isTime ? '⏱️' : '🎯' }}
    </div>
    <div>
      <p class="label mb-0">Team {{ isTime ? 'clock' : 'tries' }}</p>
      <p
        class="font-display text-5xl leading-none tabular-nums"
        :class="danger ? 'text-arcade-red' : warn ? 'text-arcade-yellow' : 'text-white'"
      >
        {{ display }}
      </p>
    </div>
    <Transition name="float-up">
      <span
        v-if="flash"
        :key="flash.id"
        class="title-stroke pointer-events-none absolute -top-4 right-3 font-display text-3xl"
        :class="flash.delta > 0 ? 'text-arcade-lime' : 'text-arcade-red'"
      >
        {{ flashText }}
      </span>
    </Transition>
  </div>
</template>

<style scoped>
.float-up-enter-active {
  transition: all 1.4s ease-out;
}
.float-up-enter-from {
  opacity: 1;
  transform: translateY(10px) scale(0.6);
}
.float-up-enter-to {
  opacity: 0;
  transform: translateY(-40px) scale(1.3);
}
.float-up-leave-active {
  transition: opacity 0.2s;
}
.float-up-leave-to {
  opacity: 0;
}
</style>
