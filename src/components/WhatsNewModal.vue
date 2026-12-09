<script setup lang="ts">
import { onUnmounted, watch } from 'vue';
import { sound } from '@/services/SoundService';
import { BOOSTERS, type Booster } from '@/types/game';
import { markNewsSeen } from '@/ui/whatsNew';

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
    if (o) {
      markNewsSeen();
      window.addEventListener('keydown', onKey);
    } else window.removeEventListener('keydown', onKey);
  },
  { immediate: true },
);
onUnmounted(() => window.removeEventListener('keydown', onKey));

const newCards: Booster[] = (['freeze', 'shield', 'steal', 'fog', 'scramble', 'xray', 'doubleDown'] as const).map(
  (t) => BOOSTERS[t],
);

const sections = [
  {
    title: 'In every game',
    color: 'text-arcade-cyan',
    items: [
      { icon: '📊', name: 'Live rival progress', text: 'See how close everyone is: each player’s best "right spot" count fills a bar. Red means they’re one digit away — and you’ll get a ⚠️ close-call alert.' },
      { icon: '😂', name: 'Emote taunts', text: 'Tap 😂 🔥 💀 👀 🐢 😈 🎉 😱 to fling a reaction across everyone’s screen — in the lobby, mid-round and on the podium.' },
      { icon: '🔥', name: 'Streaks — on fire!', text: 'Two or more improving guesses in a row set your tiles on fire. Every step adds +75 to your crack (up to +450).' },
      { icon: '🏅', name: 'End-of-game awards', text: 'Sniper, Saboteur, Clutch, Big Brain, On Fire and Turtle — handed out on the podium.' },
      { icon: '🔁', name: 'Rematch', text: 'The host can restart with the same room and teams in one tap.' },
      { icon: '💡', name: 'Smarter hints', text: 'New position clues ("slot 2 is odd", "the biggest digit is on the left"), never repeated, and they get cheaper the longer you’re stuck.' },
    ],
  },
  {
    title: 'New ways to play',
    color: 'text-arcade-pink',
    items: [
      { icon: '🤝', name: 'Relay', text: 'Each team shares one code and teammates take turns guessing. Everyone sees the team’s guesses.' },
      { icon: '🐉', name: 'Boss Vault', text: 'The whole room vs one giant code (+3 digits). Everyone’s clues are shared — crack it together.' },
      { icon: '⚡', name: 'Blitz', text: 'A fresh 1-minute clock every round, 10-second power-up picks and more rare cards.' },
      { icon: '⚔️', name: 'Sudden-death finale', text: 'Optional last round: everyone gets the SAME code. First crack wins +1500.' },
      { icon: '🗓️', name: 'Daily Vault', text: 'A solo puzzle on the home screen — one code a day for everyone, with a global leaderboard and day streaks.' },
      { icon: '📺', name: 'TV mode', text: 'Put the room on a big screen (Home → TV): live scores, progress bars, effects and giant emotes.' },
    ],
  },
  {
    title: 'You and your crew',
    color: 'text-arcade-lime',
    items: [
      { icon: '⭐', name: 'XP & levels', text: 'Earn XP for playing, cracking, winning, awards and the Daily Vault. Your profile is on the home screen.' },
      { icon: '🎨', name: 'Tile skins', text: 'Unlock Neon (lv 2), Candy (lv 4) and Gold (lv 6) tiles.' },
      { icon: '📸', name: 'Share your result', text: 'One tap on the podium makes a result card to share or save.' },
    ],
  },
];
</script>

<template>
  <Transition name="modal">
    <div v-if="open" class="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-ink-950/85 p-4" @click.self="close">
      <section class="card my-auto w-full max-w-3xl p-6 sm:p-8" role="dialog" aria-modal="true" aria-labelledby="wn-title">
        <div class="mb-5 flex items-start justify-between gap-4">
          <div>
            <p class="label mb-0">Patch notes</p>
            <h2 id="wn-title" class="font-display text-5xl">
              <span class="title-stroke text-gradient-gold">What's new ✨</span>
            </h2>
          </div>
          <button class="btn-ghost btn-sm" aria-label="Close" @click="close">✕</button>
        </div>

        <div class="mb-8">
          <h3 class="mb-2 font-display text-2xl text-arcade-yellow">🎴 Power-up draft</h3>
          <p class="mb-4 font-medium text-ink-200">
            Crack a code and you’re dealt <b class="text-white">3 random cards</b> from an 11-card deck — common, rare and epic. Keep one. Seven are brand new:
          </p>
          <div class="grid gap-3 sm:grid-cols-2">
            <div v-for="b in newCards" :key="b.type" class="card-inset flex items-center gap-3 p-3">
              <span class="text-4xl">{{ b.icon }}</span>
              <div>
                <p class="font-display text-lg">
                  {{ b.label }}
                  <span class="ml-1 text-[10px] font-bold tracking-widest" :class="b.rarity === 'epic' ? 'text-arcade-yellow' : b.rarity === 'rare' ? 'text-arcade-pink' : 'text-ink-300'">{{ b.rarity.toUpperCase() }}</span>
                </p>
                <p class="text-sm text-ink-200">{{ b.description }}</p>
              </div>
            </div>
          </div>
        </div>

        <div v-for="sec in sections" :key="sec.title" class="mb-8">
          <h3 class="mb-3 font-display text-2xl" :class="sec.color">{{ sec.title }}</h3>
          <ul class="grid gap-3 sm:grid-cols-2">
            <li v-for="it in sec.items" :key="it.name" class="card-inset flex gap-3 p-3">
              <span class="text-3xl">{{ it.icon }}</span>
              <div>
                <p class="font-display text-lg">{{ it.name }}</p>
                <p class="text-sm text-ink-200">{{ it.text }}</p>
              </div>
            </li>
          </ul>
        </div>

        <button class="btn-lime w-full text-xl" @click="close">Let's play! ▶</button>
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
