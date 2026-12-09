<script setup lang="ts">
import { computed, ref } from 'vue';
import {
  SKINS,
  levelFor,
  levelProgress,
  loadProfile,
  setSkin,
  unlockedSkins,
  xpForLevel,
  type SkinId,
} from '@/services/profile';
import { sound } from '@/services/SoundService';

const profile = ref(loadProfile());
const level = computed(() => levelFor(profile.value.xp));
const pct = computed(() => Math.round(levelProgress(profile.value.xp) * 100));
const unlocked = computed(() => unlockedSkins(profile.value.xp));
const toNext = computed(() => xpForLevel(level.value + 1) - profile.value.xp);

function pick(id: SkinId): void {
  if (!setSkin(id)) return;
  sound.play('click');
  profile.value = loadProfile();
}
</script>

<template>
  <section class="card p-5" aria-label="Your profile">
    <div class="flex items-center gap-4">
      <div class="relative flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-arcade-pink font-display text-3xl shadow-[0_5px_0_0_#a8155c]">
        {{ level }}
        <span class="absolute -bottom-2 rounded-full bg-ink-950 px-1.5 text-[10px] font-bold tracking-wider">LVL</span>
      </div>
      <div class="min-w-0 flex-1">
        <p class="font-display text-xl">{{ profile.name || 'Rookie Cracker' }}</p>
        <div class="mt-1 h-3 overflow-hidden rounded-full bg-ink-950">
          <div class="h-full rounded-full bg-gradient-to-r from-arcade-pink to-arcade-yellow transition-[width] duration-700" :style="{ width: pct + '%' }"></div>
        </div>
        <p class="mt-1 text-xs font-semibold text-ink-300">{{ profile.xp }} XP · {{ toNext }} to level {{ level + 1 }}</p>
      </div>
    </div>
    <div class="mt-4 grid grid-cols-4 gap-2 text-center text-xs font-semibold text-ink-300">
      <div><p class="font-display text-lg text-white">{{ profile.gamesPlayed }}</p>games</div>
      <div><p class="font-display text-lg text-arcade-yellow">{{ profile.wins }}</p>wins</div>
      <div><p class="font-display text-lg text-arcade-lime">{{ profile.codesCracked }}</p>cracked</div>
      <div><p class="font-display text-lg text-arcade-cyan">{{ profile.dailyStreak }}🔥</p>daily</div>
    </div>
    <p class="label mb-2 mt-4">Tile skin</p>
    <div class="grid grid-cols-4 gap-2">
      <button
        v-for="(sk, id) in SKINS"
        :key="id"
        type="button"
        class="flex flex-col items-center rounded-xl border-2 p-2 text-xs font-bold transition"
        :class="[
          profile.skin === id ? 'border-arcade-yellow bg-arcade-yellow/15 text-arcade-yellow' : 'border-ink-600 bg-ink-900/60',
          unlocked.includes(id) ? 'hover:border-ink-300' : 'cursor-not-allowed opacity-50',
        ]"
        :disabled="!unlocked.includes(id)"
        :title="unlocked.includes(id) ? sk.blurb : `Unlocks at level ${sk.level}`"
        @click="pick(id)"
      >
        <span class="text-2xl">{{ unlocked.includes(id) ? sk.icon : '🔒' }}</span>
        {{ unlocked.includes(id) ? sk.label : `Lv ${sk.level}` }}
      </button>
    </div>
  </section>
</template>
