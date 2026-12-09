<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useGameStore } from '@/stores/gameStore';
import type { GameNotification } from '@/types/game';

const store = useGameStore();

const banners = computed(() => store.notifications.filter((n) => n.banner).slice(-2));
const toasts = computed(() => store.notifications.filter((n) => !n.banner));

const border: Record<GameNotification['color'], string> = {
  green: 'border-arcade-lime shadow-glow-lime',
  red: 'border-arcade-red shadow-glow-red',
  magenta: 'border-arcade-pink shadow-glow-pink',
  cyan: 'border-arcade-cyan shadow-glow-cyan',
  yellow: 'border-arcade-yellow shadow-glow-yellow',
};
const text: Record<GameNotification['color'], string> = {
  green: 'text-arcade-lime',
  red: 'text-arcade-red',
  magenta: 'text-arcade-pink',
  cyan: 'text-arcade-cyan',
  yellow: 'text-arcade-yellow',
};
const flashColor: Record<GameNotification['color'], string> = {
  green: 'rgba(124,255,79,0.35)',
  red: 'rgba(255,61,90,0.45)',
  magenta: 'rgba(255,79,163,0.4)',
  cyan: 'rgba(46,230,255,0.35)',
  yellow: 'rgba(255,210,63,0.35)',
};

/** A quick full-screen color flash for big events (sabotage, boost…). */
const flash = ref<{ id: string; color: string } | null>(null);
watch(
  () => banners.value.at(-1)?.id,
  () => {
    const b = banners.value.at(-1);
    if (!b) return;
    flash.value = { id: b.id, color: flashColor[b.color] };
    window.setTimeout(() => {
      if (flash.value?.id === b.id) flash.value = null;
    }, 600);
  },
);
</script>

<template>
  <!-- Screen flash -->
  <Transition name="flash">
    <div
      v-if="flash"
      :key="flash.id"
      class="pointer-events-none fixed inset-0 z-[75]"
      :style="{ boxShadow: `inset 0 0 160px 40px ${flash.color}` }"
      aria-hidden="true"
    ></div>
  </Transition>

  <!-- Center banners: never block clicks on whatever is underneath. -->
  <div class="pointer-events-none fixed inset-x-0 top-24 z-[70] flex flex-col items-center gap-3 px-4" aria-live="polite">
    <TransitionGroup name="banner">
      <div
        v-for="n in banners"
        :key="n.id"
        class="w-full max-w-md rounded-3xl border-[3px] bg-ink-800 p-4 text-center"
        :class="border[n.color]"
      >
        <div class="text-5xl animate-wiggle">{{ n.icon }}</div>
        <p class="title-stroke font-display text-3xl" :class="text[n.color]">{{ n.title }}</p>
        <p class="mt-1 font-semibold text-ink-100">{{ n.message }}</p>
      </div>
    </TransitionGroup>
  </div>

  <!-- Corner toasts -->
  <div class="pointer-events-none fixed bottom-4 right-4 z-[70] flex w-[min(20rem,calc(100vw-2rem))] flex-col gap-2" aria-live="polite">
    <TransitionGroup name="toast">
      <button
        v-for="n in toasts"
        :key="n.id"
        class="pointer-events-auto flex items-start gap-3 rounded-2xl border-2 bg-ink-800 p-3 text-left shadow-card"
        :class="border[n.color]"
        @click="store.dismissNotification(n.id)"
      >
        <span class="text-2xl">{{ n.icon }}</span>
        <span class="min-w-0">
          <span class="block font-display" :class="text[n.color]">{{ n.title }}</span>
          <span class="block text-sm font-medium text-ink-200">{{ n.message }}</span>
        </span>
      </button>
    </TransitionGroup>
  </div>
</template>

<style scoped>
.flash-enter-active {
  transition: opacity 0.1s;
}
.flash-leave-active {
  transition: opacity 0.5s;
}
.flash-enter-from,
.flash-leave-to {
  opacity: 0;
}
.banner-enter-active {
  transition: all 0.45s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.banner-leave-active {
  transition: all 0.3s ease;
}
.banner-enter-from {
  opacity: 0;
  transform: scale(2) rotate(-6deg);
}
.banner-leave-to {
  opacity: 0;
  transform: translateY(-20px) scale(0.9);
}
.toast-enter-active {
  transition: all 0.35s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.toast-leave-active {
  transition: all 0.25s ease;
}
.toast-enter-from,
.toast-leave-to {
  opacity: 0;
  transform: translateX(40px);
}
.toast-move {
  transition: transform 0.3s ease;
}
</style>
