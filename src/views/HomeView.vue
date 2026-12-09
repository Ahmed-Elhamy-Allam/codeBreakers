<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useGameStore } from '@/stores/gameStore';
import { BOOSTERS, DEFAULT_ROOM_CONFIG } from '@/types/game';
import { sound } from '@/services/SoundService';
import { loadSession, clearSession, type SavedSession } from '@/services/session';
import HowToPlayModal from '@/components/HowToPlayModal.vue';
import ProfileCard from '@/components/ProfileCard.vue';
import { loadProfile } from '@/services/profile';

const router = useRouter();
const store = useGameStore();

const tab = ref<'host' | 'join' | 'tv'>('host');
const name = ref('');
const roomCode = ref('');
const busy = ref(false);
const err = ref<string | null>(null);
const showHelp = ref(false);
const saved = ref<SavedSession | null>(null);

// Attract-mode vault: tiles cycle through random digits and land on a code.
const demo = ref<(number | null)[]>([7, null, 2, null]);
let demoTimer: number | undefined;

onMounted(() => {
  sound.startMusic('/audio/ciara-level-up.mp3');
  saved.value = store.roomCode ? null : loadSession();
  if (saved.value) name.value = saved.value.name;
  else if (!name.value) name.value = loadProfile().name;
  demoTimer = window.setInterval(() => {
    const i = Math.floor(Math.random() * 4);
    demo.value[i] = demo.value[i] === null ? Math.floor(Math.random() * 10) : null;
  }, 900);
});
onUnmounted(() => {
  sound.stopMusic();
  window.clearInterval(demoTimer);
});

function selectTab(t: 'host' | 'join' | 'tv'): void {
  tab.value = t;
  err.value = null;
  sound.play('click');
}

async function host(): Promise<void> {
  if (!name.value.trim()) {
    err.value = 'Pick a player name first!';
    return;
  }
  busy.value = true;
  err.value = null;
  try {
    sound.play('click');
    await store.hostRoom(name.value.trim(), { ...DEFAULT_ROOM_CONFIG });
    await router.push('/lobby');
  } catch (e) {
    err.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

async function join(): Promise<void> {
  if (!name.value.trim()) {
    err.value = 'Pick a player name first!';
    return;
  }
  if (roomCode.value.trim().length < 4) {
    err.value = 'Room codes are 5 characters.';
    return;
  }
  busy.value = true;
  err.value = null;
  try {
    sound.play('click');
    await store.joinRoom(name.value.trim(), roomCode.value.trim());
    await router.push(store.phase === 'lobby' ? '/lobby' : '/game');
  } catch (e) {
    err.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

async function rejoin(): Promise<void> {
  busy.value = true;
  err.value = null;
  try {
    const ok = await store.resumeSession();
    if (!ok) {
      err.value = 'That room is gone. Start a new one!';
      saved.value = null;
      return;
    }
    await router.push(store.phase === 'lobby' ? '/lobby' : '/game');
  } finally {
    busy.value = false;
  }
}

function forgetSaved(): void {
  clearSession();
  saved.value = null;
}

/** Big-screen mode: join as a watcher and show the whole room. */
async function watchOnTv(): Promise<void> {
  if (roomCode.value.trim().length < 4) {
    err.value = 'Enter the room code shown in the lobby.';
    return;
  }
  busy.value = true;
  err.value = null;
  try {
    sound.play('click');
    await store.joinRoom('📺 TV', roomCode.value.trim(), { spectator: true });
    await router.push('/tv');
  } catch (e) {
    err.value = (e as Error).message;
  } finally {
    busy.value = false;
  }
}

function submit(): void {
  if (tab.value === 'host') void host();
  else if (tab.value === 'tv') void watchOnTv();
  else void join();
}

const boosters = Object.values(BOOSTERS);
const rarityTint: Record<string, string> = {
  common: 'from-arcade-cyan/25 border-arcade-cyan',
  rare: 'from-arcade-pink/30 border-arcade-pink',
  epic: 'from-arcade-yellow/30 border-arcade-yellow',
};
</script>

<template>
  <div class="mx-auto max-w-6xl">
    <div class="grid items-center gap-10 pt-2 lg:grid-cols-[1.15fr_1fr]">
      <!-- Hero -->
      <section class="text-center lg:text-left">
        <span class="chip mb-5 border-arcade-lime/60 text-arcade-lime">
          <span class="h-2 w-2 animate-pulseSoft rounded-full bg-arcade-lime"></span>
          Live team party game
        </span>
        <h1 class="font-display text-6xl leading-[0.95] sm:text-7xl">
          <span class="title-stroke block text-gradient-gold">CRACK</span>
          <span class="title-stroke block text-white">THE CODE</span>
          <span class="title-stroke block text-arcade-pink">TOGETHER!</span>
        </h1>
        <p class="mx-auto mt-5 max-w-md text-lg font-medium text-ink-200 lg:mx-0">
          Race rival teams to crack secret codes. Read the clues, share your team clock, then
          unleash power-ups to boost your crew or wreck the rest.
        </p>

        <!-- Vault -->
        <div class="card mx-auto mt-8 max-w-md p-5 lg:mx-0">
          <div class="mb-3 flex items-center justify-between text-xs font-bold uppercase tracking-widest">
            <span class="text-ink-300">🔒 Vault #0427</span>
            <span class="flex items-center gap-1.5 text-arcade-lime">
              <span class="h-2 w-2 animate-pulseSoft rounded-full bg-arcade-lime"></span>live
            </span>
          </div>
          <div class="flex justify-center gap-3">
            <div
              v-for="(d, i) in demo"
              :key="i"
              class="tile h-20 w-16 text-5xl transition-all duration-300"
              :class="d === null ? 'tile-idle text-ink-400' : i % 2 === 0 ? 'tile-correct' : 'tile-present'"
            >
              {{ d === null ? '?' : d }}
            </div>
          </div>
          <div class="mt-4 flex flex-wrap justify-center gap-2 text-xs font-semibold lg:justify-start">
            <span class="chip"><i class="h-2.5 w-2.5 rounded-full bg-arcade-green"></i> right spot</span>
            <span class="chip"><i class="h-2.5 w-2.5 rounded-full bg-arcade-gold"></i> wrong spot</span>
            <span class="chip">👥 2–4 teams</span>
          </div>
        </div>
      </section>

      <!-- Entry -->
      <section class="card p-6 sm:p-8">
        <!-- Rejoin after a refresh -->
        <div
          v-if="saved"
          class="mb-6 flex items-center gap-3 rounded-2xl border-2 border-arcade-yellow bg-arcade-yellow/10 p-4"
        >
          <span class="text-3xl animate-wiggle">🎮</span>
          <div class="flex-1">
            <p class="font-display text-lg text-arcade-yellow">Back for more, {{ saved.name }}?</p>
            <p class="text-sm text-ink-200">Jump back into room <b>{{ saved.roomCode }}</b>.</p>
          </div>
          <div class="flex flex-col gap-2">
            <button class="btn-yellow btn-sm" :disabled="busy" @click="rejoin">Rejoin</button>
            <button class="text-xs font-semibold text-ink-300 hover:text-white" @click="forgetSaved">
              dismiss
            </button>
          </div>
        </div>

        <div class="mb-6 grid grid-cols-3 gap-2 rounded-2xl bg-ink-950/60 p-1.5" role="tablist">
          <button
            role="tab"
            :aria-selected="tab === 'host'"
            class="rounded-xl py-3 font-display text-lg uppercase tracking-wide transition"
            :class="tab === 'host' ? 'bg-arcade-yellow text-ink-950 shadow-[0_4px_0_0_#c78a00]' : 'text-ink-300 hover:text-white'"
            @click="selectTab('host')"
          >
            🏠 Host
          </button>
          <button
            role="tab"
            :aria-selected="tab === 'join'"
            class="rounded-xl py-3 font-display text-lg uppercase tracking-wide transition"
            :class="tab === 'join' ? 'bg-arcade-cyan text-ink-950 shadow-[0_4px_0_0_#0e8fa8]' : 'text-ink-300 hover:text-white'"
            @click="selectTab('join')"
          >
            🚪 Join
          </button>
          <button
            role="tab"
            :aria-selected="tab === 'tv'"
            class="rounded-xl py-3 font-display text-lg uppercase tracking-wide transition"
            :class="tab === 'tv' ? 'bg-arcade-pink text-white shadow-[0_4px_0_0_#a8155c]' : 'text-ink-300 hover:text-white'"
            @click="selectTab('tv')"
          >
            📺 TV
          </button>
        </div>

        <template v-if="tab !== 'tv'">
          <label class="label" for="player-name">Player name</label>
          <input
            id="player-name"
            v-model="name"
            maxlength="16"
            placeholder="e.g. Captain Cipher"
            autocomplete="nickname"
            class="input-game mb-4"
            @keyup.enter="submit"
          />
        </template>

        <template v-if="tab === 'join' || tab === 'tv'">
          <label class="label" for="room-code">Room code</label>
          <input
            id="room-code"
            v-model="roomCode"
            maxlength="5"
            placeholder="X7K2P"
            autocomplete="off"
            class="input-game mb-4 text-center font-display text-3xl uppercase tracking-[0.4em]"
            @input="roomCode = roomCode.toUpperCase()"
            @keyup.enter="submit"
          />
          <p v-if="tab === 'join'" class="mb-5 text-sm text-ink-300">🧭 You'll pick your team in the lobby.</p>
          <p v-else class="mb-5 text-sm text-ink-300">
            📺 Put the whole room on a big screen: live scores, progress and reactions. This screen just watches.
          </p>
        </template>
        <p v-else class="mb-5 text-sm text-ink-300">
          🛠️ You set the rules: mode, timer, teams and difficulty. Then invite your crew.
        </p>

        <p
          v-if="err"
          class="mb-4 animate-pop rounded-xl border-2 border-arcade-red bg-arcade-red/15 px-4 py-2 text-sm font-semibold text-arcade-red"
          role="alert"
        >
          ⚠ {{ err }}
        </p>

        <button
          class="w-full text-xl"
          :class="tab === 'host' ? 'btn-yellow' : tab === 'tv' ? 'btn-pink' : 'btn-cyan'"
          :disabled="busy"
          @click="submit"
        >
          <span v-if="busy" class="animate-pulseSoft">Connecting…</span>
          <template v-else>{{ tab === 'host' ? 'Create room' : tab === 'tv' ? 'Watch on this screen' : 'Join room' }} ▶</template>
        </button>
        <p class="mt-4 text-center text-xs font-semibold text-ink-400">No sign-up. Just a name.</p>
      </section>
    </div>

    <!-- Daily Vault + profile -->
    <div class="mt-10 grid gap-6 lg:grid-cols-2">
      <RouterLink
        to="/daily"
        class="card group relative flex items-center gap-5 overflow-hidden p-6 transition hover:-translate-y-1 hover:border-arcade-lime hover:shadow-glow-lime"
      >
        <span class="shine"></span>
        <span class="flex h-20 w-20 shrink-0 animate-bob items-center justify-center rounded-3xl bg-arcade-lime text-5xl shadow-[0_5px_0_0_#3c9e1c]">🗓️</span>
        <div>
          <p class="chip mb-1 border-arcade-lime text-[10px] text-arcade-lime">NEW · SOLO</p>
          <p class="font-display text-3xl">Daily Vault</p>
          <p class="text-ink-200">One code a day for everyone. Fewest guesses tops the global leaderboard.</p>
          <p class="mt-2 font-display text-arcade-lime group-hover:underline">Play today's vault ▶</p>
        </div>
      </RouterLink>
      <ProfileCard />
    </div>

    <!-- How it works -->
    <section class="mt-20">
      <h2 class="mb-8 text-center font-display text-4xl">
        <span class="title-stroke">Easy to learn.</span>
        <span class="title-stroke text-arcade-cyan"> Hard to stop.</span>
      </h2>
      <div class="grid gap-5 md:grid-cols-3">
        <div
          v-for="(step, i) in [
            { icon: '⌨️', title: 'Make a guess', text: 'Everyone gets their own secret code. Type your digits and fire away.' },
            { icon: '🔍', title: 'Read the clues', text: 'Green = right digit, right spot. Gold = right digit, wrong spot.' },
            { icon: '🏆', title: 'Crack it first', text: 'Solve before your team clock runs out, then grab a power-up.' },
          ]"
          :key="i"
          class="card p-6 text-center"
        >
          <div class="mx-auto mb-3 flex h-16 w-16 animate-bob items-center justify-center rounded-2xl bg-ink-700 text-4xl" :style="{ animationDelay: i * 0.3 + 's' }">
            {{ step.icon }}
          </div>
          <p class="font-display text-sm text-arcade-yellow">STEP {{ i + 1 }}</p>
          <h3 class="font-display text-2xl">{{ step.title }}</h3>
          <p class="mt-1 text-ink-200">{{ step.text }}</p>
        </div>
      </div>

      <h3 class="mb-5 mt-14 text-center font-display text-3xl">
        <span class="title-stroke text-arcade-pink">Power-ups</span>
      </h3>
      <div class="grid grid-cols-2 gap-4 md:grid-cols-4">
        <div
          v-for="b in boosters"
          :key="b.type"
          class="rounded-3xl border-2 bg-gradient-to-b to-ink-800 p-5 text-center shadow-card transition hover:-translate-y-1 hover:rotate-1"
          :class="rarityTint[b.rarity]"
        >
          <p class="mb-1 text-[10px] font-bold tracking-widest text-ink-300">{{ b.rarity.toUpperCase() }}</p>
          <div class="text-5xl">{{ b.icon }}</div>
          <p class="mt-2 font-display text-xl">{{ b.label }}</p>
          <p class="text-sm text-ink-200">{{ b.description }}</p>
        </div>
      </div>

      <div class="mt-10 flex justify-center">
        <button class="btn-pink" @click="showHelp = true; sound.play('click')">📖 Full rules</button>
      </div>
    </section>
    <HowToPlayModal :open="showHelp" @close="showHelp = false" />
  </div>
</template>
