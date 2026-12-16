<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { storeToRefs } from 'pinia';
import { useGameStore } from '../stores/game';
import { useGameI18n } from '../composables/useGameI18n';

// Readiness is confirmed in the role popup (RoleRevealOverlay); this screen
// only shows the progress while everyone looks at their role.
const store = useGameStore();
const { t } = useGameI18n();
const { room, playerId } = storeToRefs(store);

const players = computed(() => room.value?.players ?? []);
const self = computed(() => players.value.find((p) => p.id === playerId.value) || null);
const readyCount = computed(() => players.value.filter((p) => p.connected && p.ready).length);
const totalCount = computed(() => players.value.filter((p) => p.connected).length);

const now = ref(Date.now());
let timer: ReturnType<typeof setInterval> | null = null;
const remainingSeconds = computed(() => {
  const endsAt = room.value?.roleRevealEndsAt;
  if (!endsAt) return null;
  return Math.max(0, Math.ceil((endsAt - now.value) / 1000));
});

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
  <section v-if="room" class="panel">
    <h2>{{ t('roleReveal.title') }}</h2>
    <p>{{ t('roleReveal.hint') }}</p>
    <p v-if="self?.ready" style="color: #4ade80">{{ t('roleReveal.readyStatus') }}</p>
    <p>{{ t('roleReveal.playersReady', { ready: readyCount, total: totalCount }) }}</p>
    <p v-if="remainingSeconds !== null">
      {{ t('roleReveal.startsIn', { seconds: remainingSeconds }) }}
    </p>
  </section>
</template>
