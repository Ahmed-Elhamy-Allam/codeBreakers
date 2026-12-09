<script setup lang="ts">
import { useGameStore } from '@/stores/gameStore';
import { EMOTES } from '@/types/game';

const store = useGameStore();
</script>

<template>
  <div class="flex flex-wrap items-center justify-center gap-1.5" role="toolbar" aria-label="Send a reaction">
    <button
      v-for="e in EMOTES"
      :key="e"
      type="button"
      class="emote-btn"
      :aria-label="`React ${e}`"
      :title="`React ${e}`"
      @click="store.sendEmote(e)"
    >
      {{ e }}
    </button>
  </div>
</template>

<style scoped>
.emote-btn {
  display: flex;
  height: 2.5rem;
  width: 2.5rem;
  align-items: center;
  justify-content: center;
  border-radius: 9999px;
  border: 2px solid #3f2894;
  background: rgba(15, 8, 41, 0.7);
  font-size: 1.35rem;
  transition: transform 0.15s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.emote-btn:hover {
  transform: translateY(-3px) scale(1.15);
  border-color: #ffd23f;
}
.emote-btn:active {
  transform: scale(0.9);
}
</style>
