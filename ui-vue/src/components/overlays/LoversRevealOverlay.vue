<script setup lang="ts">
import { computed } from 'vue';
import { storeToRefs } from 'pinia';
import { useGameStore } from '../../stores/game';
import { useGameI18n } from '../../composables/useGameI18n';

// Reuses the role-reveal overlay styles (global in RoleRevealOverlay.vue).
const store = useGameStore();
const { t } = useGameI18n();
const { room } = storeToRefs(store);

const loverName = computed(() => room.value?.loverName ?? null);

function dismiss() {
  store.loversRevealPrompt = false;
}
</script>

<template>
  <div class="role-reveal-overlay lovers-reveal-overlay" @click.self="dismiss">
    <div class="panel role-reveal-panel">
      <p class="role-reveal-greeting">{{ t('overlays.loversTitle') }}</p>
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
      <button type="button" class="role-reveal-btn" @click="dismiss">
        {{ t('common.gotIt') }}
      </button>
    </div>
  </div>
</template>
