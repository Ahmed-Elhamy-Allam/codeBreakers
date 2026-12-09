<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import confetti from 'canvas-confetti';
import { useGameStore } from '@/stores/gameStore';
import CodeInput from '@/components/CodeInput.vue';
import GuessHistory from '@/components/GuessHistory.vue';
import { DAILY_CODE_LENGTH, type DailyEntry, type GuessResult } from '@/types/game';
import { loadProfile, recordDaily, saveProfile, type XpResult } from '@/services/profile';
import { sound } from '@/services/SoundService';
import { formatDuration } from '@/ui/teamStyle';
import { ApiRequestError } from '@/services/api';

const store = useGameStore();
const profile = loadProfile();

const date = ref('');
const length = ref(DAILY_CODE_LENGTH);
const history = ref<GuessResult[]>([]);
const solved = ref(false);
const seconds = ref<number | null>(null);
const startedAt = ref<number | null>(null);
const submitted = ref(false);
const name = ref(profile.name);
const top = ref<DailyEntry[]>([]);
const me = ref<DailyEntry | null>(null);
const total = ref(0);
const busy = ref(false);
const err = ref<string | null>(null);
const xp = ref<XpResult | null>(null);
const copied = ref(false);
const now = ref(Date.now());
const inputRef = ref<InstanceType<typeof CodeInput> | null>(null);
let timer: number | undefined;

const api = () => store.deps.api.daily;
const storageKey = () => `mpu:dailyState:${date.value}:${profile.id}`;

function persist(): void {
  try {
    localStorage.setItem(
      storageKey(),
      JSON.stringify({ history: history.value, solved: solved.value, seconds: seconds.value, startedAt: startedAt.value, submitted: submitted.value }),
    );
  } catch {
    /* ignore */
  }
}

function restore(): void {
  try {
    const raw = localStorage.getItem(storageKey());
    if (!raw) return;
    const s = JSON.parse(raw);
    history.value = s.history ?? [];
    solved.value = !!s.solved;
    seconds.value = s.seconds ?? null;
    startedAt.value = s.startedAt ?? null;
    submitted.value = !!s.submitted;
  } catch {
    /* ignore */
  }
}

async function loadBoard(): Promise<void> {
  try {
    const b = await api().board(profile.id);
    top.value = b.top;
    me.value = b.me;
    total.value = b.total;
  } catch {
    /* board is optional */
  }
}

onMounted(async () => {
  timer = window.setInterval(() => (now.value = Date.now()), 1000);
  try {
    const info = await api().info();
    date.value = info.date;
    length.value = info.codeLength;
  } catch (e) {
    err.value = (e as Error).message;
    date.value = new Date().toISOString().slice(0, 10);
  }
  restore();
  void loadBoard();
});
onUnmounted(() => window.clearInterval(timer));

const elapsed = computed(() => {
  if (seconds.value != null) return seconds.value;
  if (startedAt.value == null) return 0;
  return Math.max(0, Math.round((now.value - startedAt.value) / 1000));
});

async function onSubmit(guess: number[]): Promise<void> {
  if (busy.value || solved.value) return;
  busy.value = true;
  err.value = null;
  try {
    sound.play('submit');
    const res = await api().guess(profile.id, guess);
    if (startedAt.value == null) startedAt.value = Date.now();
    history.value = [...history.value, res.result];
    if (res.result.solved) {
      solved.value = true;
      seconds.value = res.seconds ?? elapsed.value;
      sound.play('victory');
      void confetti({ particleCount: 200, spread: 110, origin: { y: 0.6 }, disableForReducedMotion: true });
      xp.value = recordDaily(date.value, res.tries);
    } else {
      sound.play(res.result.correctCount >= length.value - 1 ? 'close' : 'wrong');
      inputRef.value?.reset();
    }
    persist();
  } catch (e) {
    if (e instanceof ApiRequestError && e.status === 409) {
      solved.value = true;
      persist();
    }
    err.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

async function submitScore(): Promise<void> {
  busy.value = true;
  err.value = null;
  try {
    const p = loadProfile();
    p.name = name.value.trim().slice(0, 20);
    saveProfile(p);
    await api().submit(profile.id, name.value.trim() || 'Anonymous');
    submitted.value = true;
    persist();
    sound.play('powerup');
    await loadBoard();
  } catch (e) {
    err.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

/** Spoiler-free result grid, Wordle style. */
const grid = computed(() =>
  history.value
    .map((g) => g.feedback.map((f) => (f === 'correct' ? '🟩' : f === 'present' ? '🟨' : '⬛')).join(''))
    .join('\n'),
);
async function copyResult(): Promise<void> {
  const text = `🔐 MAUIPOWERUP Daily Vault ${date.value}\nCracked in ${history.value.length} · ${formatDuration(elapsed.value)}\n${grid.value}`;
  try {
    await navigator.clipboard?.writeText(text);
    copied.value = true;
    window.setTimeout(() => (copied.value = false), 2000);
  } catch {
    /* ignore */
  }
}
</script>

<template>
  <div class="mx-auto max-w-5xl">
    <div class="mb-6 text-center">
      <p class="chip mb-3 border-arcade-lime text-arcade-lime">🗓️ {{ date || 'today' }} · same code for everyone</p>
      <h1 class="animate-slam font-display text-6xl">
        <span class="title-stroke text-gradient-gold">DAILY VAULT</span>
      </h1>
      <p class="mt-2 font-semibold text-ink-200">
        Crack today's {{ length }}-digit code in as few guesses as you can. Fewest guesses, then fastest, wins the day.
      </p>
    </div>

    <div class="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <section class="space-y-5">
        <div class="card p-6 sm:p-8">
          <div class="mb-4 flex justify-center gap-3 text-sm font-bold">
            <span class="chip">🎯 {{ history.length }} guesses</span>
            <span class="chip">⏱ {{ formatDuration(elapsed) }}</span>
          </div>
          <div v-if="solved" class="py-4 text-center">
            <p class="animate-bob text-7xl">🏆</p>
            <p class="mt-2 animate-slam font-display text-5xl"><span class="title-stroke text-arcade-lime">VAULT CRACKED!</span></p>
            <p class="mt-2 font-display text-xl text-arcade-yellow">
              {{ history.length }} guesses · {{ formatDuration(elapsed) }}
            </p>
            <p v-if="xp" class="mt-2 font-semibold text-arcade-lime">
              +{{ xp.gained }} XP<span v-if="xp.levelAfter > xp.levelBefore"> · ⬆ level {{ xp.levelAfter }}!</span>
            </p>

            <div v-if="!submitted" class="mx-auto mt-5 max-w-sm text-left">
              <label class="label" for="daily-name">Name for the leaderboard</label>
              <div class="flex gap-2">
                <input id="daily-name" v-model="name" maxlength="20" class="input-game" placeholder="Captain Cipher" @keyup.enter="submitScore" />
                <button class="btn-lime" :disabled="busy" @click="submitScore">Post</button>
              </div>
            </div>
            <pre class="mx-auto mt-5 w-fit text-left text-lg leading-tight">{{ grid }}</pre>
            <button class="btn-cyan mt-3" @click="copyResult">{{ copied ? '✓ Copied!' : '📋 Copy result' }}</button>
            <p class="mt-3 text-sm text-ink-300">Come back tomorrow for a new vault.</p>
          </div>
          <CodeInput
            v-else
            ref="inputRef"
            :length="length"
            :locked-positions="[]"
            :locked-values="{}"
            :disabled="busy"
            :busy="busy"
            @submit="onSubmit"
          />
          <p v-if="err" class="mt-4 rounded-xl border-2 border-arcade-red bg-arcade-red/15 px-4 py-2 text-sm font-semibold text-arcade-red" role="alert">
            ⚠ {{ err }}
          </p>
        </div>
        <GuessHistory :history="history" reveal-all />
      </section>

      <aside class="card h-fit p-5">
        <p class="mb-3 font-display text-2xl">🌍 Today's top crackers</p>
        <ol class="space-y-2">
          <li
            v-for="e in top"
            :key="e.playerId"
            class="flex items-center gap-3 rounded-xl bg-ink-900/70 px-3 py-2 font-semibold"
            :class="e.playerId === profile.id ? 'ring-2 ring-arcade-yellow' : ''"
          >
            <span class="w-8 font-display text-lg">{{ ['🥇', '🥈', '🥉'][e.rank - 1] ?? '#' + e.rank }}</span>
            <span class="flex-1 truncate">{{ e.name }}</span>
            <span class="text-arcade-yellow">🎯 {{ e.tries }}</span>
            <span class="w-14 text-right text-ink-300">{{ formatDuration(e.seconds) }}</span>
          </li>
          <li v-if="top.length === 0" class="text-ink-400">Nobody has cracked it yet. Be the first!</li>
        </ol>
        <p v-if="me && me.rank > top.length" class="mt-3 rounded-xl bg-arcade-yellow/15 px-3 py-2 font-semibold text-arcade-yellow">
          You: #{{ me.rank }} · 🎯 {{ me.tries }} · {{ formatDuration(me.seconds) }}
        </p>
        <p class="mt-3 text-sm text-ink-300">{{ total }} cracker{{ total === 1 ? '' : 's' }} today</p>
        <RouterLink to="/" class="btn-ghost mt-5 w-full">🏠 Back to the arcade</RouterLink>
      </aside>
    </div>
  </div>
</template>
