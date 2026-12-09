<script setup lang="ts">
import { onUnmounted, watch } from 'vue';
import { sound } from '@/services/SoundService';
import { BOOSTERS, BOOSTER_PICK_SECONDS, VARIANTS } from '@/types/game';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ (e: 'close'): void }>();

function close(): void {
  sound.play('click');
  emit('close');
}

function onKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') close();
}
watch(
  () => props.open,
  (o) => {
    if (o) window.addEventListener('keydown', onKey);
    else window.removeEventListener('keydown', onKey);
  },
);
onUnmounted(() => window.removeEventListener('keydown', onKey));

const boosters = Object.values(BOOSTERS);
</script>

<template>
  <Transition name="modal">
    <div
      v-if="open"
      class="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-ink-950/85 p-4"
      @click.self="close"
    >
      <section
        class="card my-auto w-full max-w-3xl p-6 sm:p-8"
        role="dialog"
        aria-modal="true"
        aria-labelledby="htp-title"
      >
        <div class="mb-5 flex items-start justify-between gap-4">
          <div>
            <p class="label mb-0">Field guide</p>
            <h2 id="htp-title" class="font-display text-5xl">
              <span class="title-stroke text-gradient-gold">How to play</span>
            </h2>
          </div>
          <button class="btn-ghost btn-sm" aria-label="Close" @click="close">✕</button>
        </div>

        <p class="mb-6 text-lg font-medium text-ink-200">
          A live team race. Every player cracks their <b class="text-white">own</b> secret code, but
          your team shares one clock (or pool of tries). Solve fast, help teammates, mess with rivals.
        </p>

        <div class="mb-8 grid gap-3 sm:grid-cols-3">
          <div v-for="(s, i) in [
            { icon: '🏠', title: 'Set up', text: 'The host picks Time or Tries, teams (2–4), rounds and difficulty. Friends join with the room code.' },
            { icon: '⌨️', title: 'Crack', text: 'Everyone guesses their own code at once. Read the clues to narrow it down.' },
            { icon: '🎁', title: 'Power up', text: 'Solve it to grab a power-up that helps your team or hits the others.' },
          ]" :key="i" class="card-inset p-4">
            <div class="text-4xl">{{ s.icon }}</div>
            <h3 class="mt-1 font-display text-xl">{{ s.title }}</h3>
            <p class="text-sm text-ink-200">{{ s.text }}</p>
          </div>
        </div>

        <h3 class="mb-3 font-display text-2xl text-arcade-cyan">Reading the clues</h3>
        <div class="mb-4 grid gap-3 sm:grid-cols-3">
          <div class="flex items-center gap-3">
            <span class="tile tile-correct h-12 w-11 text-2xl">7</span>
            <p class="text-sm"><b class="text-arcade-lime">Right spot.</b> Locks in green (if the host turned locking on).</p>
          </div>
          <div class="flex items-center gap-3">
            <span class="tile tile-present h-12 w-11 text-2xl">3</span>
            <p class="text-sm"><b class="text-arcade-yellow">Wrong spot.</b> It's in the code, somewhere else.</p>
          </div>
          <div class="flex items-center gap-3">
            <span class="tile tile-absent h-12 w-11 text-2xl">0</span>
            <p class="text-sm"><b class="text-ink-200">Not in the code.</b> Cross it off.</p>
          </div>
        </div>
        <p class="card-inset mb-8 p-3 text-sm text-ink-200">
          Example: code <b class="text-arcade-lime">1234</b>, guess <b class="text-white">1328</b> →
          <b class="text-arcade-lime">🎯 1</b> right spot (the 1) and <b class="text-arcade-yellow">🔄 2</b> wrong spot (the 3 and 2).
        </p>

        <h3 class="mb-3 font-display text-2xl text-arcade-cyan">Clock, hints &amp; points</h3>
        <ul class="mb-8 space-y-2 font-medium text-ink-200">
          <li>⏱️ <b class="text-white">Team pool:</b> your team's time (or tries) drains as you play. Leftovers roll into the next round.</li>
          <li>💡 <b class="text-white">Hints</b> cost from <i>your team's</i> pool and give a math clue — never the digits.</li>
          <li>🏆 <b class="text-white">Points</b> reward cracking first and fast. Hints cost points. Run dry and you score 0 that round.</li>
          <li>🎁 Crack it and you're dealt 3 random power-up cards. You get {{ BOOSTER_PICK_SECONDS }} seconds to keep one, or one is picked for you.</li>
          <li>🔥 <b class="text-white">Streaks:</b> 2+ improving guesses in a row puts you on fire — bonus points when you crack it.</li>
          <li>💡 Hints get cheaper the longer you've been guessing.</li>
        </ul>

        <h3 class="mb-3 font-display text-2xl text-arcade-cyan">Game types</h3>
        <div class="mb-3 grid gap-3 sm:grid-cols-2">
          <div v-for="(v, id) in VARIANTS" :key="id" class="card-inset flex items-center gap-3 p-3">
            <span class="text-4xl">{{ v.icon }}</span>
            <div>
              <p class="font-display text-lg">{{ v.label }}</p>
              <p class="text-sm text-ink-200">{{ v.blurb }}</p>
            </div>
          </div>
        </div>
        <p class="mb-8 text-sm text-ink-200">
          ⚔️ <b class="text-white">Sudden-death finale</b> (optional): the last round gives everyone the same code — first crack wins +1500.
        </p>

        <h3 class="mb-3 font-display text-2xl text-arcade-cyan">Power-ups</h3>
        <div class="mb-8 grid gap-3 sm:grid-cols-2">
          <div v-for="b in boosters" :key="b.type" class="card-inset flex items-center gap-3 p-3">
            <span class="text-4xl">{{ b.icon }}</span>
            <div>
              <p class="font-display text-lg">
                {{ b.label }}
                <span class="ml-1 text-[10px] font-bold tracking-widest text-ink-300">{{ b.rarity.toUpperCase() }}</span>
              </p>
              <p class="text-sm text-ink-200">{{ b.description }}</p>
            </div>
          </div>
        </div>

        <button class="btn-lime w-full text-xl" @click="close">Got it — let's play! ▶</button>
      </section>
    </div>
  </Transition>
</template>

<style scoped>
.modal-enter-active {
  transition: all 0.35s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.modal-leave-active {
  transition: opacity 0.2s;
}
.modal-enter-from {
  opacity: 0;
  transform: scale(0.9);
}
.modal-leave-to {
  opacity: 0;
}
</style>
