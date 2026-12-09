<script setup lang="ts">
import { useGameStore } from '@/stores/gameStore';

defineProps<{ big?: boolean }>();
const store = useGameStore();
</script>

<template>
  <div class="pointer-events-none fixed inset-0 z-[55] overflow-hidden" aria-hidden="true">
    <div
      v-for="e in store.emotes"
      :key="e.id"
      class="emote-float absolute bottom-0 flex flex-col items-center"
      :style="{ left: e.x + '%' }"
    >
      <span :class="big ? 'text-8xl' : 'text-6xl'" class="drop-shadow-lg">{{ e.emoji }}</span>
      <span class="mt-1 rounded-full bg-ink-950/80 px-2 py-0.5 text-xs font-bold text-white">
        {{ store.players[e.playerId]?.name ?? '?' }}
      </span>
    </div>
  </div>
</template>

<style scoped>
.emote-float {
  animation: emote-rise 2.6s cubic-bezier(0.22, 0.61, 0.36, 1) forwards;
}
@keyframes emote-rise {
  0% {
    transform: translateY(20%) scale(0.4) rotate(-10deg);
    opacity: 0;
  }
  12% {
    transform: translateY(-15vh) scale(1.2) rotate(6deg);
    opacity: 1;
  }
  50% {
    transform: translateY(-45vh) scale(1) rotate(-6deg);
  }
  100% {
    transform: translateY(-85vh) scale(0.9) rotate(4deg);
    opacity: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .emote-float {
    animation: none;
    bottom: 20%;
  }
}
</style>
