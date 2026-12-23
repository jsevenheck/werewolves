<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, inject, ref } from 'vue';
import { useGameStore } from './stores/game';
import { useSocket } from './composables/useSocket';
import { useNarrator } from './composables/useNarrator';
import { useGameI18n } from './composables/useGameI18n';
import { notify } from './utils/helpers';
import type { WerewolvesGameConfig } from './types/config';
import type { StoredSession } from '@shared/types';
import {
  NIGHT_TO_DAY_DELAY_MS,
  DAY_TO_NIGHT_DELAY_MS,
  POST_REVEAL_DELAY_MS,
  POST_MAYOR_DELAY_MS,
  POST_ARMOR_DELAY_MS,
  LOVERS_REVEAL_TIMEOUT_MS,
} from '@shared/constants';

import Landing from './components/Landing.vue';
import Lobby from './components/Lobby.vue';
import RoleReveal from './components/RoleReveal.vue';
import MayorPhase from './components/MayorPhase.vue';
import ArmorPhase from './components/ArmorPhase.vue';
import NightPhase from './components/NightPhase.vue';
import SeerResultOverlay from './components/overlays/SeerResultOverlay.vue';
import DayPhase from './components/DayPhase.vue';
import GameOver from './components/GameOver.vue';
import HunterOverlay from './components/overlays/HunterOverlay.vue';
import MayorSelectionOverlay from './components/overlays/MayorSelectionOverlay.vue';
import RoleRevealOverlay from './components/overlays/RoleRevealOverlay.vue';
import LoversRevealOverlay from './components/overlays/LoversRevealOverlay.vue';
import HeaderPanel from './components/panels/Header.vue';
import PlayersPanel from './components/panels/PlayersPanel.vue';
import LogsPanel from './components/panels/LogsPanel.vue';
import HostControlPanel from './components/panels/HostControlPanel.vue';
import RulesPanel from './components/panels/RulesPanel.vue';
import AdminPage from './components/AdminPage.vue';

// Injected config from app.provide('werewolvesConfig', { ... })
const config = inject<Partial<WerewolvesGameConfig>>('werewolvesConfig', {});

function normalizeAssetsBasePath(path: string): string {
  const trimmed = path.trim();
  if (!trimmed) return '';
  const normalized = trimmed.replace(/\/+$/, '');
  if (
    normalized.startsWith('/') ||
    normalized.startsWith('http://') ||
    normalized.startsWith('https://')
  ) {
    return normalized;
  }
  const baseUrl = import.meta.env.BASE_URL || '/';
  const base = baseUrl.endsWith('/') ? baseUrl.slice(0, -1) : baseUrl;
  const relative = normalized.replace(/^\/+/, '');
  return `${base}/${relative}`;
}

const effectiveAssetsBasePath = config.assetsBasePath
  ? normalizeAssetsBasePath(config.assetsBasePath)
  : undefined;

// Admin route is gated by the `?admin=1` query string. We deliberately
// avoid pulling in a router for this — the admin page is a sibling root
// to the existing phase UI and uses its own socket connection.
const isAdminRoute = ref(false);
function detectAdminRoute() {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  return params.get('admin') === '1';
}
isAdminRoute.value = detectAdminRoute();

const store = useGameStore();
const { t, localizeError, localizeMessage, roleName } = useGameI18n();

// The player socket is only wired when we are NOT on the admin route. The
// admin page creates its own socket via `useAdminSocket` and never shares
// state with this player socket.
const socket = useSocket({
  url: '/g/werewolves',
});
const {
  enabled: narratorEnabled,
  unlocked: narratorUnlocked,
  unlockInProgress: narratorUnlockInProgress,
  toggle: toggleNarrator,
  resetNarrator,
  bindGestureUnlock,
  cleanupNarrator,
} = useNarrator(effectiveAssetsBasePath);

const phase = computed(() => store.room?.phase || null);
const hasRoom = computed(() => !!store.room);
const hunterPrompt = computed(() => store.hunterPrompt && store.room?.awaitingHunterShot);
const mayorPrompt = computed(() => store.mayorPrompt && store.room?.awaitingMayorSelection);
const roleRevealPrompt = computed(
  () => store.roleRevealPrompt && store.room?.phase === 'roleReveal' && !store.room.phaseTransition
);
const seerResultPrompt = computed(() =>
  store.room?.self?.seerResultPending ? (store.room.seerResult ?? null) : null
);
const loversRevealPrompt = computed(
  () => store.loversRevealPrompt && !!store.room && store.room.phase !== 'ended'
);
const phaseTransition = computed(() => store.room?.phaseTransition || null);
const winner = computed(() => store.room?.winner || null);
const mayorName = computed(() => {
  if (!store.room?.mayorId) return null;
  return store.room.players.find((player) => player.id === store.room?.mayorId)?.name ?? null;
});

const transitionDurations: Record<string, number> = {
  postReveal: POST_REVEAL_DELAY_MS,
  postMayor: POST_MAYOR_DELAY_MS,
  postArmor: POST_ARMOR_DELAY_MS,
  nightToDay: NIGHT_TO_DAY_DELAY_MS,
  dayToNight: DAY_TO_NIGHT_DELAY_MS,
};

const transitionMessage = computed(() => {
  if (!phaseTransition.value) return '';
  if (phaseTransition.value === 'postMayor') {
    return mayorName.value
      ? t('app.transition.postMayorWithName', { name: mayorName.value })
      : t('app.transition.postMayor');
  }
  // Without a couple (Amor skipped or a Lover left) everyone keeps their eyes
  // closed, as the narrator says (computeNarrationKey plays 'night').
  if (phaseTransition.value === 'postArmor' && !store.room?.loversAssigned) {
    return t('app.transition.postArmorNoLovers');
  }
  // With the Mayor enabled the Mayor election comes next, not the night.
  if (phaseTransition.value === 'postReveal' && store.room?.passiveRoleConfig?.mayor) {
    return t('app.transition.postRevealMayor');
  }
  const transitionKey = `app.transition.${phaseTransition.value}`;
  return t(transitionKey, t('app.transition.fallback'));
});

const transitionDurationSeconds = computed(() => {
  if (!phaseTransition.value) return 0;
  if (store.room?.loversReveal) return Math.round(LOVERS_REVEAL_TIMEOUT_MS / 1000);
  return Math.round((transitionDurations[phaseTransition.value] ?? NIGHT_TO_DAY_DELAY_MS) / 1000);
});

const dayResults = computed(() => {
  if (phaseTransition.value !== 'dayToNight' || !store.room) return null;
  if (store.room.lastDayDeaths.length) {
    return { type: 'deaths' as const, deaths: store.room.lastDayDeaths };
  }
  return {
    type: 'message' as const,
    message: localizeMessage(
      store.room.lastDayMessageI18n,
      store.room.lastDayMessage || t('app.voteResults.noElimination')
    ),
  };
});

const isHost = computed(() => store.room?.hostId === store.playerId);
const showHostSkip = computed(() => isHost.value && !!phaseTransition.value);

// Pending actions
const mayorSelectionPending = computed(
  () => store.room?.mayorSelectionPending && !store.room?.awaitingMayorSelection
);
const hunterShotPending = computed(
  () => store.room?.hunterShotPending && !store.room?.awaitingHunterShot
);

function skipStep() {
  if (!store.playerId || !store.room) return;
  socket.emit('hostSkipStep', { roomCode: store.room.code, playerId: store.playerId });
}

function attemptResume(saved: StoredSession): Promise<boolean> {
  return new Promise((resolve) => {
    if (!saved.resumeToken) {
      notify(t('app.notifications.savedSessionExpired'));
      store.clearSession();
      resolve(false);
      return;
    }
    socket.emit('resumePlayer', saved, (res) => {
      if (res && 'error' in res && res.error) {
        // The server rejected the session for good (room gone, player removed): leave the old room view.
        notify(localizeError(res));
        store.resetState();
        store.clearSession();
        resolve(false);
        return;
      }
      store.setPlayer(saved.playerId, saved.name, saved.resumeToken);
      store.roomCode = saved.roomCode;
      store.resyncPrompts = true;
      socket.emit('requestState', { roomCode: saved.roomCode, playerId: saved.playerId });
      resolve(true);
    });
  });
}

function onRoomUpdate(room: import('@shared/types').RoomView) {
  store.updateRoom(room);
}

function onHunterPrompt() {
  store.hunterPrompt = true;
}

function onMayorPrompt() {
  store.mayorPrompt = true;
}

function leaveClosedRoom(message: string) {
  notify(message);
  store.resetState();
  store.clearSession();
  // The server disconnects right after this event, and socket.io does not reconnect a
  // server-side disconnect on its own; the landing page needs a live socket again.
  socket.once('disconnect', () => socket.connect());
}

function onRoomClosed() {
  leaveClosedRoom(t('app.notifications.roomClosed'));
}

function onKicked() {
  leaveClosedRoom(t('app.notifications.kicked'));
}

function onConnect() {
  if (store.playerId && store.roomCode && store.resumeToken) {
    void attemptResume({
      roomCode: store.roomCode,
      playerId: store.playerId,
      name: store.playerName || '',
      resumeToken: store.resumeToken,
    });
  }
}

onMounted(() => {
  // On the admin route we do NOT wire the player socket. The admin page
  // creates its own connection via `useAdminSocket`.
  if (isAdminRoute.value) {
    return;
  }

  // Bind gesture-based narrator unlock
  bindGestureUnlock();

  // Restore saved session or wait for Landing interaction
  const saved = store.loadSession();
  if (saved?.resumeToken) {
    void attemptResume(saved);
  }

  socket.on('connect', onConnect);
  socket.on('roomUpdate', onRoomUpdate);
  socket.on('hunterPrompt', onHunterPrompt);
  socket.on('mayorPrompt', onMayorPrompt);
  socket.on('roomClosed', onRoomClosed);
  socket.on('kicked', onKicked);
});

onBeforeUnmount(() => {
  cleanupNarrator();
  socket.off('connect', onConnect);
  socket.off('roomUpdate', onRoomUpdate);
  socket.off('hunterPrompt', onHunterPrompt);
  socket.off('mayorPrompt', onMayorPrompt);
  socket.off('roomClosed', onRoomClosed);
  socket.off('kicked', onKicked);
});
</script>

<template>
  <!-- While a popup is open the game behind it takes no focus or clicks. -->
  <div
    class="werewolves-root app"
    tabindex="-1"
    :inert="
      !!(roleRevealPrompt || loversRevealPrompt || hunterPrompt || mayorPrompt || seerResultPrompt)
    "
  >
    <!-- Admin route (`?admin=1`) replaces the entire phase UI with a
         self-contained admin console. The admin page uses its own socket
         connection and Pinia store; it never touches the game state. -->
    <AdminPage v-if="isAdminRoute" />

    <!-- Show Landing when no room is active -->
    <Landing v-else-if="!hasRoom" :socket="socket" />

    <!-- In-game view -->
    <template v-else>
      <HeaderPanel
        :socket="socket"
        :narrator-enabled="narratorEnabled"
        :narrator-unlocked="narratorUnlocked"
        :narrator-unlock-in-progress="narratorUnlockInProgress"
        :on-toggle-narrator="toggleNarrator"
        :on-reset-narrator="resetNarrator"
      />

      <!-- Phase transition -->
      <template v-if="phaseTransition">
        <section class="panel">
          <h2>{{ t('app.transition.title') }}</h2>
          <p>{{ transitionMessage }}</p>
          <p>
            {{
              t(
                store.room?.loversReveal
                  ? 'app.transition.durationUpTo'
                  : 'app.transition.duration',
                {
                  seconds: transitionDurationSeconds,
                }
              )
            }}
          </p>
          <template v-if="dayResults">
            <h3>{{ t('app.voteResults.title') }}</h3>
            <template v-if="dayResults.type === 'deaths'">
              <ul>
                <li v-for="(entry, i) in dayResults.deaths" :key="i">
                  {{ entry.name }} ({{ roleName(entry.role || 'villager') }})
                </li>
              </ul>
            </template>
            <p v-else>{{ dayResults.message }}</p>
          </template>
          <button v-if="showHostSkip" id="host-skip-btn" type="button" @click="skipStep">
            {{ t('app.transition.skip') }}
          </button>
        </section>
      </template>

      <!-- Winner / Game Over -->
      <template v-else-if="winner">
        <GameOver :socket="socket" />
      </template>

      <!-- Active phases -->
      <template v-else>
        <Lobby v-if="phase === 'lobby'" :socket="socket" />
        <RoleReveal v-else-if="phase === 'roleReveal'" :socket="socket" />
        <MayorPhase v-else-if="phase === 'mayor'" :socket="socket" />
        <ArmorPhase v-else-if="phase === 'armor'" :socket="socket" />
        <NightPhase v-else-if="phase === 'night'" :socket="socket" />
        <DayPhase v-else-if="phase === 'day'" :socket="socket" />
      </template>

      <!-- Pending actions panels -->
      <section v-if="mayorSelectionPending" class="panel">
        <h2>{{ t('app.pending.mayorTitle') }}</h2>
        <p>{{ t('app.pending.mayorDescription') }}</p>
        <button v-if="isHost" id="skip-mayor-selection" type="button" @click="skipStep">
          {{ t('app.pending.skipMayor') }}
        </button>
      </section>

      <section v-if="hunterShotPending" class="panel">
        <h2>{{ t('app.pending.hunterTitle') }}</h2>
        <p>{{ t('app.pending.hunterDescription') }}</p>
        <button v-if="isHost" id="skip-hunter-shot" type="button" @click="skipStep">
          {{ t('app.pending.skipHunter') }}
        </button>
      </section>

      <PlayersPanel :socket="socket" />
      <RulesPanel v-if="phase === 'lobby'" />
      <LogsPanel :socket="socket" />
      <HostControlPanel :socket="socket" />

      <!-- Overlays -->
      <Teleport to="body">
        <RoleRevealOverlay v-if="roleRevealPrompt" :socket="socket" />
        <LoversRevealOverlay v-if="loversRevealPrompt" :socket="socket" />
        <HunterOverlay v-if="hunterPrompt" :socket="socket" />
        <MayorSelectionOverlay v-if="mayorPrompt" :socket="socket" />
        <SeerResultOverlay v-if="seerResultPrompt" :socket="socket" :result="seerResultPrompt" />
      </Teleport>
    </template>
  </div>
</template>
