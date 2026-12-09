<script setup lang="ts">
import { computed, watch } from 'vue';
import { useGameStore } from '@/stores/gameStore';
import { sound } from '@/services/SoundService';

/** Big "ROUND N · 3 · 2 · 1 · GO!" splash while the round clock is held. */
const store = useGameStore();
const count = computed(() => Math.ceil(store.countdownMs / 1000));
const visible = computed(() => store.phase === 'playing' && store.countdownMs > 0 && !store.isSpectator);
const label = computed(() => (count.value > 3 ? `ROUND ${store.round}` : String(count.value)));

watch(count, (c, prev) => {
  if (!visible.value) return;
  if (c >= 1 && c <= 3 && c !== prev) sound.play('countdown');
});
watch(visible, (v, was) => {
  if (!v && was) sound.play('go');
});
</script>

<template>
  <Transition name="fade">
    <div
      v-if="visible"
      class="fixed inset-0 z-40 flex flex-col items-center justify-center bg-ink-950/80"
      aria-live="assertive"
    >
      <p class="mb-2 font-display text-2xl uppercase tracking-[0.3em] text-ink-200">
        Round {{ store.round }} / {{ store.config.rounds }}
      </p>
      <span :key="label" class="title-stroke animate-slam font-display text-[9rem] leading-none text-gradient-gold sm:text-[12rem]">
        {{ label }}
      </span>
      <p class="mt-4 font-display text-xl text-arcade-cyan">Get ready to crack!</p>
    </div>
  </Transition>
</template>

<style scoped>
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.3s;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
