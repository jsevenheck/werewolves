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

const remainingSeconds = computed(() => {
  const endsAt = room.value?.mayorSelectionEndsAt;
  if (!endsAt) return null;
  return Math.max(0, Math.ceil((endsAt - now.value) / 1000));
});

function formatSeconds(seconds: number) {
  const secs = seconds % 60;
  return `${Math.floor(seconds / 60)}:${secs < 10 ? `0${secs}` : secs}`;
}

const targets = computed(() => {
  return (room.value?.players || []).filter((p) => p.alive && p.id !== playerId.value);
});
useLiveSelection(selectedTarget, targets, {
  onDrop: () => {
    // If the focused submit button becomes disabled, keep focus on the remaining control.
    if (targetSelect.value?.form?.contains(document.activeElement)) targetSelect.value.focus();
  },
});

function submitSelection() {
  if (!selectedTarget.value || !playerId.value) return;
  // Only close when the server clears the prompt. The target can leave before the choice arrives.
  props.socket.emit('selectMayor', {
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
  if (timer) clearInterval(timer);
});
</script>

<template>
  <div
    id="mayor-overlay"
    class="mayor-overlay"
    role="dialog"
    aria-modal="true"
    aria-labelledby="mayor-title"
  >
    <div class="panel overlay-panel">
      <div v-if="remainingSeconds !== null" class="overlay-timer">
        {{ formatSeconds(remainingSeconds) }}
      </div>
      <h2 id="mayor-title">{{ t('overlays.mayorTitle') }}</h2>
      <p>{{ t('overlays.mayorDescription') }}</p>
      <form id="mayor-form" class="actions" @submit.prevent="submitSelection">
        <label>
          <span>{{ t('overlays.mayorChoose') }}</span>
          <select ref="targetSelect" v-model="selectedTarget" name="target" required>
            <option value="">{{ t('common.selectPlayer') }}</option>
            <option v-for="player in targets" :key="player.id" :value="player.id">
              {{ player.name }}
            </option>
          </select>
        </label>
        <button type="submit" :disabled="!selectedTarget">{{ t('overlays.mayorAppoint') }}</button>
      </form>
    </div>
  </div>
</template>
