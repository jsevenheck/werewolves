<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { storeToRefs } from 'pinia';
import { useGameStore } from '../stores/game';
import { useGameI18n } from '../composables/useGameI18n';
import { notify } from '../utils/helpers';
import LanguageSwitcher from './settings/LanguageSwitcher.vue';
import type { TypedSocket } from '../composables/useSocket';
import type { StoredSession } from '@shared/types';
import { MAX_PLAYER_NAME_LENGTH } from '@shared/constants';

interface Props {
  socket: TypedSocket;
}

const props = defineProps<Props>();
const store = useGameStore();
const { t, localizeError } = useGameI18n();

const createName = ref('');
const pendingCreateName = ref<string | null>(null);
const creatingRoom = ref(false);
const createRoomSlow = ref(false);
const joinName = ref('');
const joinCode = ref('');
let landingActive = true;
let createTimer: number | undefined;

onBeforeUnmount(() => {
  landingActive = false;
  window.clearTimeout(createTimer);
});

const { storedSession: savedSession } = storeToRefs(store);

function enterRoom(params: {
  roomCode: string;
  playerId: string;
  name: string;
  resumeToken: string;
}) {
  store.roomCode = params.roomCode;
  store.setPlayer(params.playerId, params.name, params.resumeToken);
  props.socket.emit('requestState', { roomCode: params.roomCode, playerId: params.playerId });
}

function attemptResume(saved: StoredSession) {
  if (!saved.resumeToken) {
    notify(t('app.notifications.savedSessionExpired'));
    store.clearSession();
    return;
  }
  props.socket.emit('resumePlayer', saved, (res) => {
    if (res && 'error' in res && res.error) {
      notify(localizeError(res));
      store.clearSession();
    } else {
      store.setPlayer(saved.playerId, saved.name, saved.resumeToken);
      store.roomCode = saved.roomCode;
      props.socket.emit('requestState', { roomCode: saved.roomCode, playerId: saved.playerId });
    }
  });
}

function createRoom() {
  // The server deduplicates retries by socket and name. A retry must reuse
  // the original name even if the form value changed while we were waiting.
  const name = pendingCreateName.value ?? createName.value.trim();
  if (!name || creatingRoom.value) return;
  pendingCreateName.value = name;
  creatingRoom.value = true;
  createRoomSlow.value = false;
  const timer = window.setTimeout(() => {
    creatingRoom.value = false;
    createRoomSlow.value = true;
  }, 5000);
  createTimer = timer;

  // The room snapshot can arrive first and unmount Landing. Keep accepting the
  // acknowledgement: it is the only message carrying the host's resume token.
  props.socket.emit('createRoom', { name }, (payload) => {
    window.clearTimeout(timer);
    const currentAttempt = landingActive && createTimer === timer;
    if (currentAttempt) {
      creatingRoom.value = false;
      createRoomSlow.value = false;
      pendingCreateName.value = null;
    }
    if (!payload || 'error' in payload) {
      if (currentAttempt && payload?.error) notify(localizeError(payload));
      return;
    }
    if (!payload.roomCode || !payload.playerId || !payload.resumeToken) return;
    if (store.roomCode) {
      // Ignore a late reply if the player already entered a different room.
      if (store.roomCode !== payload.roomCode || store.playerId !== payload.playerId) return;
    } else if (!currentAttempt) {
      // Landing was replaced (and possibly shown again), or a newer create was sent.
      return;
    }
    enterRoom({
      roomCode: payload.roomCode,
      playerId: payload.playerId,
      name,
      resumeToken: payload.resumeToken,
    });
  });
}

function joinRoom() {
  const name = joinName.value.trim();
  const code = joinCode.value.trim().toUpperCase();
  if (!name || code.length !== 4) return;
  props.socket.emit('joinRoom', { name, code }, (payload) => {
    if (!payload || 'error' in payload) {
      if (payload?.error) {
        notify(localizeError(payload));
      }
      return;
    }
    if (!payload.roomCode || !payload.playerId || !payload.resumeToken) return;
    enterRoom({
      roomCode: payload.roomCode,
      playerId: payload.playerId,
      name,
      resumeToken: payload.resumeToken,
    });
  });
}

function resumeSession() {
  if (savedSession.value) {
    attemptResume(savedSession.value);
  }
}

onMounted(() => {
  const params = new URLSearchParams(window.location.search);
  const roomFromLink = params.get('room')?.trim().toUpperCase();
  if (roomFromLink && /^[A-Z0-9]{4}$/.test(roomFromLink)) {
    joinCode.value = roomFromLink;
  }
});
</script>

<template>
  <div class="landing-root">
    <div class="landing-lang"><LanguageSwitcher /></div>
    <section class="panel">
      <h1>{{ t('landing.title') }}</h1>
      <p>{{ t('landing.subtitle') }}</p>
      <form id="create-form" @submit.prevent="createRoom">
        <label>
          <span>{{ t('landing.yourName') }}</span>
          <input
            v-model="createName"
            :disabled="pendingCreateName !== null"
            name="name"
            required
            :maxlength="MAX_PLAYER_NAME_LENGTH"
            :placeholder="t('landing.namePlaceholder')"
          />
        </label>
        <button type="submit" :disabled="creatingRoom">{{ t('landing.createLobby') }}</button>
        <p v-if="createRoomSlow" role="status">{{ t('landing.createLobbySlow') }}</p>
      </form>
    </section>
    <section class="panel">
      <h2>{{ t('landing.joinTitle') }}</h2>
      <form id="join-form" @submit.prevent="joinRoom">
        <label>
          <span>{{ t('landing.yourName') }}</span>
          <input v-model="joinName" name="name" required :maxlength="MAX_PLAYER_NAME_LENGTH" />
        </label>
        <label>
          <span>{{ t('landing.roomCode') }}</span>
          <input
            v-model="joinCode"
            name="code"
            required
            maxlength="4"
            placeholder="ABCD"
            style="text-transform: uppercase"
          />
        </label>
        <button type="submit">{{ t('landing.joinGame') }}</button>
      </form>
      <div
        v-if="savedSession?.resumeToken"
        style="margin-top: 1rem; display: flex; flex-direction: column; gap: 0.5rem"
      >
        <button id="resume-btn" @click="resumeSession">
          {{
            t('landing.resumeSession', { roomCode: savedSession.roomCode, name: savedSession.name })
          }}
        </button>
      </div>
    </section>
  </div>
</template>

<style scoped>
.landing-root {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
}
.landing-lang {
  position: absolute;
  top: 1.5rem;
  right: 1.5rem;
  /* The panels are stacking contexts (backdrop-filter) and would cover it. */
  z-index: 1;
}
@media (max-width: 480px) {
  .landing-root {
    gap: 1rem;
  }
  .landing-lang {
    position: static;
  }
}
</style>
