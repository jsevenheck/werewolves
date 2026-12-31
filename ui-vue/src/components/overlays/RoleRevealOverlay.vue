<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { storeToRefs } from 'pinia';
import { useGameStore } from '../../stores/game';
import { ROLE_DETAILS } from '../../utils/roleDetails';
import { notify } from '../../utils/helpers';
import { useGameI18n } from '../../composables/useGameI18n';
import type { TypedSocket } from '../../composables/useSocket';
import { useDialogFocus } from '../../composables/useDialogFocus';

const props = defineProps<{ socket: TypedSocket }>();
const store = useGameStore();
const { t, roleName, roleDescription, localizeError } = useGameI18n();
const { room } = storeToRefs(store);

const self = computed(() => {
  if (!room.value || !store.playerId) return null;
  return room.value.players.find((p) => p.id === store.playerId) ?? null;
});

const selfRole = computed(() => room.value?.self?.role ?? null);
const info = computed(() => (selfRole.value ? ROLE_DETAILS[selfRole.value] : null));
const readyCount = computed(
  () => (room.value?.players ?? []).filter((p) => p.connected && p.ready).length
);
const totalCount = computed(() => (room.value?.players ?? []).filter((p) => p.connected).length);

const now = ref(Date.now());
let timer: ReturnType<typeof setInterval> | null = null;
const remainingSeconds = computed(() => {
  const endsAt = room.value?.roleRevealEndsAt;
  if (!endsAt) return null;
  return Math.max(0, Math.ceil((endsAt - now.value) / 1000));
});

const confirmButton = ref<HTMLButtonElement | null>(null);
useDialogFocus(confirmButton);

// "Got it" marks the player ready; the game starts once everyone is ready
// (or when the server's 30s timeout runs out).
function confirm() {
  store.roleRevealPrompt = false;
  if (!room.value || !store.playerId) return;
  props.socket.emit('markReady', { roomCode: room.value.code, playerId: store.playerId }, (res) => {
    if (res && 'error' in res && res.error) {
      notify(localizeError(res));
      store.roleRevealPrompt = room.value?.phase === 'roleReveal';
    }
  });
}

onMounted(() => {
  timer = setInterval(() => {
    now.value = Date.now();
  }, 1000);
});

onBeforeUnmount(() => {
  if (timer) clearInterval(timer);
});
</script>

<template>
  <div
    class="role-reveal-overlay"
    role="dialog"
    aria-modal="true"
    aria-labelledby="role-reveal-title"
  >
    <div class="panel role-reveal-panel">
      <div v-if="remainingSeconds !== null" class="overlay-timer">{{ remainingSeconds }}s</div>
      <p class="role-reveal-greeting">{{ t('overlays.roleRevealGreeting') }}</p>
      <h2
        id="role-reveal-title"
        class="role-reveal-name"
        :style="{ color: info?.color ?? '#f8fafc' }"
      >
        {{ roleName(selfRole) }}
      </h2>
      <p class="role-reveal-description">{{ roleDescription(selfRole) }}</p>
      <p v-if="self" class="role-reveal-player-name">
        {{ t('common.player', { name: self.name }) }}
      </p>
      <p class="role-reveal-player-name">
        {{ t('roleReveal.playersReady', { ready: readyCount, total: totalCount }) }}
      </p>
      <button ref="confirmButton" type="button" class="role-reveal-btn" @click="confirm">
        {{ t('common.gotIt') }}
      </button>
    </div>
  </div>
</template>

<style>
.role-reveal-overlay {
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

.role-reveal-panel {
  max-width: 420px;
  width: 100%;
  background: rgba(15, 23, 42, 0.92);
  border: 1px solid rgba(148, 163, 184, 0.2);
  border-radius: 16px;
  padding: 2rem 1.5rem 1.5rem;
  box-shadow: 0 10px 35px rgba(0, 0, 0, 0.4);
  backdrop-filter: blur(8px);
  text-align: center;
  /* Small landscape screens: the panel scrolls instead of pushing the button off-screen. */
  max-height: 100%;
  overflow-y: auto;
  overflow-wrap: anywhere;
  overscroll-behavior: contain;
}

.role-reveal-greeting {
  margin: 0 0 0.25rem;
  font-size: 1rem;
  color: rgba(148, 163, 184, 0.8);
  letter-spacing: 0.05em;
  text-transform: uppercase;
}

.role-reveal-name {
  margin: 0 0 1rem;
  font-size: 2.25rem;
  font-weight: 700;
  line-height: 1.1;
}

.role-reveal-description {
  margin: 0 0 1.25rem;
  font-size: 1rem;
  color: rgba(226, 232, 240, 0.85);
  line-height: 1.5;
}

.role-reveal-player-name {
  margin: 0 0 1.25rem;
  font-size: 0.85rem;
  color: rgba(148, 163, 184, 0.6);
}

.role-reveal-btn {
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

.role-reveal-btn:hover {
  background: linear-gradient(135deg, #9a3412, #7c2d12);
}
</style>
