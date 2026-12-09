<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useGameStore } from '@/stores/gameStore';
import { TEAM_META, type TeamId } from '@/types/game';
import { sound } from '@/services/SoundService';

const store = useGameStore();

const open = ref(false);
const draft = ref('');
const listRef = ref<HTMLElement | null>(null);

const messages = computed(() => store.chat);

const teamColor: Record<string, string> = {
  cyan: 'text-arcade-cyan',
  magenta: 'text-arcade-pink',
  yellow: 'text-arcade-yellow',
  green: 'text-arcade-lime',
};

/** Our own id for chat (real player id if joined, else the stable chat id). */
const myChatId = computed(() => store.localPlayer?.id || store.chatId);

/** Name color: team color in-game, neutral cyan for anonymous chatters. */
function nameClass(teamId?: string): string {
  if (!teamId) return 'text-ink-200';
  return teamColor[TEAM_META[teamId as TeamId]?.color] ?? 'text-ink-200';
}

function scrollToBottom(): void {
  void nextTick(() => {
    if (listRef.value) listRef.value.scrollTop = listRef.value.scrollHeight;
  });
}

watch(
  () => store.chat.length,
  () => {
    if (open.value) scrollToBottom();
  },
);

function toggle(): void {
  open.value = !open.value;
  sound.play('click');
  if (open.value) {
    store.clearUnreadChat();
    scrollToBottom();
  }
}

async function send(): Promise<void> {
  const text = draft.value.trim();
  if (!text) return;
  draft.value = '';
  await store.sendChat(text);
  scrollToBottom();
}

function fmtTime(ts: number): string {
  const d = new Date(ts);
  return `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`;
}
</script>

<template>
  <button
    class="btn-cyan fixed bottom-4 left-4 z-[65] rounded-full px-5 py-3"
    :aria-expanded="open"
    aria-label="Open chat"
    @click="toggle"
  >
    💬 <span class="hidden sm:inline">Chat</span>
    <span
      v-if="store.unreadChat > 0 && !open"
      class="absolute -right-1 -top-1 flex h-6 min-w-6 animate-pop items-center justify-center rounded-full bg-arcade-pink px-1.5 font-display text-sm text-white"
    >
      {{ store.unreadChat > 9 ? '9+' : store.unreadChat }}
    </span>
  </button>

  <Transition name="slide">
    <section
      v-if="open"
      class="card fixed bottom-24 left-4 z-[65] flex h-[60vh] max-h-[480px] w-[min(24rem,calc(100vw-2rem))] flex-col border-arcade-cyan p-0"
      aria-label="Chat"
    >
      <header class="flex items-center justify-between border-b-2 border-ink-700 px-4 py-3">
        <div>
          <h3 class="font-display text-xl">💬 Trash talk</h3>
          <p class="text-xs font-semibold text-ink-300">
            you're <span class="text-arcade-yellow">{{ store.chatDisplayName() }}</span>
          </p>
        </div>
        <button class="btn-ghost btn-sm" aria-label="Close chat" @click="toggle">✕</button>
      </header>

      <div ref="listRef" class="flex-1 space-y-2 overflow-y-auto px-4 py-3">
        <p v-if="messages.length === 0" class="py-10 text-center font-semibold text-ink-400">
          Say hi, taunt your rivals, rally your team… 🎤
        </p>
        <div v-for="m in messages" :key="m.id" class="flex" :class="m.playerId === myChatId ? 'justify-end' : ''">
          <div
            class="max-w-[85%] rounded-2xl px-3 py-2"
            :class="m.playerId === myChatId ? 'rounded-br-sm bg-arcade-cyan/20' : 'rounded-bl-sm bg-ink-900'"
          >
            <div class="mb-0.5 flex items-center gap-2">
              <span class="text-xs font-bold" :class="nameClass(m.teamId)">
                {{ m.playerName }}<span v-if="m.anonymous" class="text-ink-400" title="hasn't joined a room yet"> · guest</span>
              </span>
              <span class="text-[10px] text-ink-400">{{ fmtTime(m.ts) }}</span>
            </div>
            <p class="break-words text-sm font-medium text-white">{{ m.text }}</p>
          </div>
        </div>
      </div>

      <footer class="flex gap-2 border-t-2 border-ink-700 p-3">
        <input
          v-model="draft"
          maxlength="200"
          placeholder="Type a message…"
          aria-label="Chat message"
          class="input-game py-2 text-base"
          @keyup.enter="send"
        />
        <button class="btn-cyan btn-sm px-4" :disabled="!draft.trim()" @click="send">Send</button>
      </footer>
    </section>
  </Transition>
</template>

<style scoped>
.slide-enter-active {
  transition: all 0.3s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.slide-leave-active {
  transition: all 0.25s ease;
}
.slide-enter-from,
.slide-leave-to {
  opacity: 0;
  transform: translateY(20px) scale(0.95);
}
</style>
