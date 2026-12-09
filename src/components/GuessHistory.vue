<script setup lang="ts">
import { useGameStore } from '@/stores/gameStore';
import type { GuessResult, SlotFeedback } from '@/types/game';
import { avatarFor } from '@/ui/teamStyle';

const props = defineProps<{
  history: (GuessResult & { by?: string })[];
  /** Fog attack: clues hidden for a few seconds. */
  fogged?: boolean;
  /** Shared code (Relay / Boss Vault): show who made each guess. */
  shared?: 'team' | 'room' | null;
  /** Always colour every slot (Daily Vault gives full feedback). */
  revealAll?: boolean;
}>();
const store = useGameStore();
const title = () =>
  props.shared === 'team' ? '📜 Team guesses' : props.shared === 'room' ? '📜 Room guesses' : '📜 Your guesses';

const tileClass: Record<SlotFeedback, string> = {
  correct: 'tile-correct',
  present: 'tile-present',
  absent: 'tile-absent',
};
</script>

<template>
  <div class="card p-0">
    <div class="flex items-center justify-between border-b-2 border-ink-700 px-5 py-3">
      <p class="flex items-center gap-2 font-display text-lg">
        {{ title() }}
        <span class="rounded-full bg-ink-950 px-2.5 py-0.5 text-sm text-arcade-yellow">{{ history.length }}</span>
      </p>
      <span class="hidden text-xs font-semibold uppercase tracking-wider text-ink-400 sm:inline">
        {{ shared === 'team' ? 'your team sees this' : shared === 'room' ? 'everyone sees this' : 'only you see this' }}
      </span>
    </div>

    <div class="flex flex-wrap items-center gap-2 border-b-2 border-ink-700 px-5 py-2 text-xs font-semibold">
      <template v-if="revealAll || store.config.lockCorrect">
        <span class="chip"><i class="h-2.5 w-2.5 rounded-full bg-arcade-green"></i> right spot</span>
        <span class="chip"><i class="h-2.5 w-2.5 rounded-full bg-arcade-gold"></i> wrong spot</span>
        <span class="chip"><i class="h-2.5 w-2.5 rounded-full bg-ink-600"></i> not in code</span>
      </template>
      <span v-else class="text-ink-300">🧠 Counts only — positions stay secret. Think hard!</span>
    </div>

    <div class="relative max-h-[340px] overflow-y-auto p-3" :class="fogged ? 'fogged' : ''">
      <div
        v-if="fogged"
        class="pointer-events-none absolute inset-0 z-10 flex items-center justify-center font-display text-3xl text-white"
        role="status"
      >
        <span class="animate-bob rounded-2xl bg-ink-950/70 px-5 py-3">🌫️ FOGGED!</span>
      </div>
      <TransitionGroup name="row" tag="ul" class="flex flex-col-reverse gap-2">
        <li
          v-for="(g, idx) in history"
          :key="(g.by ?? '') + g.attemptNumber + '-' + idx"
          class="flex flex-wrap items-center gap-3 rounded-2xl bg-ink-900/60 px-3 py-2"
        >
          <span v-if="shared && g.by" class="text-xl" :title="store.players[g.by]?.name">{{ avatarFor(g.by) }}</span>
          <span class="w-7 font-display text-ink-400">#{{ g.attemptNumber }}</span>
          <div class="flex gap-1.5" style="perspective: 400px">
            <span
              v-for="(d, i) in g.guess"
              :key="i"
              class="tile h-10 w-9 animate-flipIn text-xl"
              :class="revealAll || store.config.lockCorrect || g.solved ? tileClass[g.feedback[i]] : 'tile-idle'"
              :style="{ animationDelay: i * 70 + 'ms' }"
            >
              {{ d }}
            </span>
          </div>
          <div class="ml-auto flex items-center gap-2 text-sm font-bold">
            <span class="flex items-center gap-1 rounded-lg bg-arcade-green/20 px-2 py-1 text-arcade-lime" :title="`${g.correctCount} right digit, right spot`">
              🎯 {{ g.correctCount }}
            </span>
            <span class="flex items-center gap-1 rounded-lg bg-arcade-gold/20 px-2 py-1 text-arcade-yellow" :title="`${g.presentCount} right digit, wrong spot`">
              🔄 {{ g.presentCount }}
            </span>
            <span v-if="g.solved" class="text-xl">🏆</span>
          </div>
        </li>
      </TransitionGroup>

      <div v-if="history.length === 0" class="flex flex-col items-center gap-1 py-8 text-center">
        <span class="animate-bob text-4xl">🔐</span>
        <p class="font-display text-lg text-ink-200">Blank slate. Hidden code.</p>
        <p class="text-sm text-ink-400">Make your first guess — every miss is a clue.</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.fogged ul {
  filter: blur(9px) saturate(0.4);
  transition: filter 0.3s;
}
.row-enter-active {
  transition: all 0.35s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.row-enter-from {
  opacity: 0;
  transform: translateY(-12px) scale(0.95);
}
</style>
