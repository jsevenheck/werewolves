<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { storeToRefs } from 'pinia';
import { useGameStore } from '../../stores/game';
import { useGameI18n } from '../../composables/useGameI18n';
import type { TypedSocket } from '../../composables/useSocket';
import { useDialogFocus } from '../../composables/useDialogFocus';

interface Props {
  socket: TypedSocket;
  result: { name: string; result: string };
}

const props = defineProps<Props>();

const { t, seerResultLabel } = useGameI18n();
const store = useGameStore();
const { room, playerId } = storeToRefs(store);

const isWerewolf = props.result.result === 'Werewolf';
const confirmButton = ref<HTMLButtonElement | null>(null);
useDialogFocus(confirmButton);

// Countdown of the server's 30s timeout; the night moves on by itself afterwards.
const now = ref(Date.now());
let timer: ReturnType<typeof setInterval> | null = null;
const remainingSeconds = computed(() => {
  const endsAt = room.value?.seerResultEndsAt;
  if (!endsAt) return null;
  return Math.max(0, Math.ceil((endsAt - now.value) / 1000));
});
onMounted(() => {
  timer = setInterval(() => {
    now.value = Date.now();
  }, 1000);
});
onUnmounted(() => {
  if (timer) clearInterval(timer);
});

function dismiss() {
  if (!room.value || !playerId.value) return;
  props.socket.emit('seerContinue', { roomCode: room.value.code, playerId: playerId.value });
}
</script>

<template>
  <div
    class="seer-result-overlay"
    role="dialog"
    aria-modal="true"
    aria-labelledby="seer-result-name seer-result-alignment"
    @click.self="dismiss"
  >
    <div class="panel seer-result-panel">
      <div v-if="remainingSeconds !== null" class="overlay-timer">{{ remainingSeconds }}s</div>
      <p class="seer-result-greeting">{{ t('overlays.seerGreeting') }}</p>
      <h2 id="seer-result-name" class="seer-result-name">{{ result.name }}</h2>
      <p
        id="seer-result-alignment"
        class="seer-result-alignment"
        :class="isWerewolf ? 'seer-result-wolf' : 'seer-result-safe'"
      >
        {{ seerResultLabel(result.result) }}
      </p>
      <button ref="confirmButton" type="button" class="seer-result-btn" @click="dismiss">
        {{ t('common.gotIt') }}
      </button>
    </div>
  </div>
</template>

<style>
.seer-result-overlay {
  position: fixed;
  inset: 0;
  background: rgba(3, 7, 18, 0.88);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1.5rem;
  z-index: 100;
  font-family: 'Space Grotesk', 'Avenir Next', 'Segoe UI', sans-serif;
  color: #f8fafc;
}

.seer-result-panel {
  max-width: 380px;
  max-height: 100%;
  width: 100%;
  background: rgba(15, 23, 42, 0.92);
  border: 1px solid rgba(148, 163, 184, 0.2);
  border-radius: 16px;
  padding: 2rem 1.5rem 1.5rem;
  box-shadow: 0 10px 35px rgba(0, 0, 0, 0.4);
  backdrop-filter: blur(8px);
  text-align: center;
  overflow: auto;
  overflow-wrap: anywhere;
  overscroll-behavior: contain;
}

.seer-result-greeting {
  margin: 0 0 0.25rem;
  font-size: 1rem;
  color: rgba(148, 163, 184, 0.8);
  letter-spacing: 0.05em;
  text-transform: uppercase;
}

.seer-result-name {
  margin: 0 0 0.75rem;
  font-size: 2rem;
  font-weight: 700;
  line-height: 1.1;
}

.seer-result-alignment {
  margin: 0 0 1.5rem;
  font-size: 1.25rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

.seer-result-wolf {
  color: #ef4444;
}

.seer-result-safe {
  color: #4ade80;
}

.seer-result-btn {
  cursor: pointer;
  font: inherit;
  font-weight: 600;
  padding: 0.65rem 1.5rem;
  border-radius: 10px;
  border: none;
  background: linear-gradient(135deg, #c2410c, #9a3412);
  color: #fff;
  width: 100%;
}

.seer-result-btn:hover {
  background: linear-gradient(135deg, #9a3412, #7c2d12);
}
</style>
