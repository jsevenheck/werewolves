<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from 'vue';
import { storeToRefs } from 'pinia';
import { useGameStore } from '../../stores/game';
import { useGameI18n } from '../../composables/useGameI18n';
import type { TypedSocket } from '../../composables/useSocket';
import { useDialogFocus } from '../../composables/useDialogFocus';
import { useLiveSelection } from '../../composables/useLiveSelection';

interface Props {
  socket: TypedSocket;
}

const props = defineProps<Props>();
const store = useGameStore();
const { t } = useGameI18n();
const { room, roomCode, playerId } = storeToRefs(store);

const selectedTarget = ref('');
// The target list comes first: nothing can be submitted before a choice.
const targetSelect = ref<HTMLSelectElement | null>(null);
useDialogFocus(targetSelect);
const now = ref(Date.now());
let timer: ReturnType<typeof setInterval> | null = null;

const hunterShotEndsAt = computed(() => room.value?.hunterShotEndsAt ?? null);
const remainingSeconds = computed(() => {
  if (!hunterShotEndsAt.value) return null;
  const remainingMs = hunterShotEndsAt.value - now.value;
  return Math.max(0, Math.ceil(remainingMs / 1000));
});

function formatSeconds(seconds: number) {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  const padded = secs < 10 ? `0${secs}` : `${secs}`;
  return `${mins}:${padded}`;
}

const targets = computed(() => {
  return (room.value?.players || []).filter((p) => p.alive);
});
useLiveSelection(selectedTarget, targets, {
  onDrop: () => {
    // If the focused submit button becomes disabled, keep focus on the remaining control.
    if (targetSelect.value?.form?.contains(document.activeElement)) targetSelect.value.focus();
  },
});

function submitShot() {
  if (!selectedTarget.value || !playerId.value) return;
  // Only close when the server clears the prompt. The target can leave before the shot arrives.
  props.socket.emit('hunterShoot', {
    roomCode: roomCode.value,
    playerId: playerId.value,
    targetId: selectedTarget.value,
  });
}

onMounted(() => {
  timer = setInterval(() => {
    now.value = Date.now();
  }, 1000);
});

onBeforeUnmount(() => {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
});
</script>

<template>
  <div
    id="hunter-overlay"
    class="hunter-overlay"
    role="dialog"
    aria-modal="true"
    aria-labelledby="hunter-title"
  >
    <div class="panel overlay-panel">
      <div v-if="remainingSeconds !== null" class="overlay-timer">
        {{ formatSeconds(remainingSeconds) }}
      </div>
      <h2 id="hunter-title">{{ t('overlays.hunterTitle') }}</h2>
      <form id="hunter-form" class="actions" @submit.prevent="submitShot">
        <label>
          <span>{{ t('overlays.hunterChoose') }}</span>
          <select ref="targetSelect" v-model="selectedTarget" name="target" required>
            <option value="">{{ t('common.selectPlayer') }}</option>
            <option v-for="player in targets" :key="player.id" :value="player.id">
              {{ player.name }}
            </option>
          </select>
        </label>
        <button type="submit" :disabled="!selectedTarget">{{ t('overlays.hunterFire') }}</button>
      </form>
    </div>
  </div>
</template>
