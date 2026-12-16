<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { storeToRefs } from 'pinia';
import { useGameStore } from '../../stores/game';
import { useGameI18n } from '../../composables/useGameI18n';
import type { TypedSocket } from '../../composables/useSocket';
import { useDialogFocus } from '../../composables/useDialogFocus';

// Reuses the role-reveal overlay styles (global in RoleRevealOverlay.vue).
const props = defineProps<{ socket: TypedSocket }>();
const store = useGameStore();
const { t } = useGameI18n();
const { room, roomCode, playerId } = storeToRefs(store);

const loverName = computed(() => room.value?.loverName ?? null);
const progress = computed(() => room.value?.loversReveal ?? null);

const now = ref(Date.now());
let timer: ReturnType<typeof setInterval> | null = null;
const remainingSeconds = computed(() => {
  const endsAt = progress.value?.endsAt;
  if (!endsAt) return null;
  return Math.max(0, Math.ceil((endsAt - now.value) / 1000));
});

const confirmButton = ref<HTMLButtonElement | null>(null);
useDialogFocus(confirmButton);

function confirm() {
  store.loversRevealPrompt = false;
  // The first night starts early once every connected player confirmed.
  if (!playerId.value || !progress.value) return;
  props.socket.emit('acknowledgeLovers', { roomCode: roomCode.value, playerId: playerId.value });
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
    id="lovers-overlay"
    class="role-reveal-overlay"
    role="dialog"
    aria-modal="true"
    aria-labelledby="lovers-title"
  >
    <div class="panel role-reveal-panel">
      <div v-if="remainingSeconds !== null" class="overlay-timer">{{ remainingSeconds }}s</div>
      <p id="lovers-title" class="role-reveal-greeting">{{ t('overlays.loversTitle') }}</p>
      <template v-if="loverName">
        <h2 class="role-reveal-name" style="color: #f472b6">
          {{ t('overlays.loversInLove', { name: loverName }) }}
        </h2>
        <p class="role-reveal-description">{{ t('overlays.loversRule') }}</p>
      </template>
      <h2 v-else class="role-reveal-name" style="font-size: 1.5rem">
        {{ t('overlays.loversNotInLove') }}
      </h2>
      <p class="role-reveal-player-name">{{ t('overlays.loversHint') }}</p>
      <p v-if="progress" class="role-reveal-player-name">
        {{
          t('overlays.loversProgress', {
            acknowledged: progress.acknowledged,
            required: progress.required,
          })
        }}
      </p>
      <button
        id="lovers-confirm-btn"
        ref="confirmButton"
        type="button"
        class="role-reveal-btn"
        @click="confirm"
      >
        {{ t('common.gotIt') }}
      </button>
    </div>
  </div>
</template>
