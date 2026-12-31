import { defineStore } from 'pinia';
import type { RoomView, StoredSession } from '@shared/types';

const STORAGE_KEY = 'werewolves.session';

interface GameState {
  room: RoomView | null;
  roomCode: string;
  playerId: string;
  playerName: string;
  resumeToken: string;
  hunterPrompt: boolean;
  mayorPrompt: boolean;
  roleRevealPrompt: boolean;
  loversRevealPrompt: boolean;
  /** Set after a resume: the next snapshot decides which popups are open. */
  resyncPrompts: boolean;
  roleVisible: boolean;
  storedSession: StoredSession | null;
  pendingVote: string | null | undefined;
  pendingMayorVote: string | undefined;
  pendingWolfVote: string | undefined;
  updateConfigTimeoutId: number | null;
}

export const useGameStore = defineStore('werewolves-game', {
  state: (): GameState => ({
    room: null,
    roomCode: '',
    playerId: '',
    playerName: '',
    resumeToken: '',
    hunterPrompt: false,
    mayorPrompt: false,
    roleRevealPrompt: false,
    loversRevealPrompt: false,
    resyncPrompts: false,
    roleVisible: false,
    storedSession: (() => {
      try {
        return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null') as StoredSession | null;
      } catch {
        return null;
      }
    })(),
    pendingVote: undefined,
    pendingMayorVote: undefined,
    pendingWolfVote: undefined,
    updateConfigTimeoutId: null,
  }),

  getters: {
    self(state): RoomView['self'] {
      return state.room?.self || null;
    },
    isAlive(state): boolean {
      return state.room?.self?.alive ?? false;
    },
    isHost(state): boolean {
      return state.room?.hostId === state.playerId;
    },
    phase(state): string {
      return state.room?.phase || 'lobby';
    },
  },

  actions: {
    saveSession() {
      if (!this.playerId || !this.roomCode || !this.resumeToken) return;
      const payload: StoredSession = {
        playerId: this.playerId,
        roomCode: this.roomCode,
        name: this.playerName,
        resumeToken: this.resumeToken,
      };
      this.storedSession = payload;
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      } catch {
        // Storage can be blocked or full. Keep the session usable in this tab.
      }
    },

    loadSession(): StoredSession | null {
      return this.storedSession;
    },

    clearSession() {
      this.storedSession = null;
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch {
        // Storage access must not interrupt room teardown or reconnect.
      }
    },

    resetState() {
      this.room = null;
      this.roomCode = '';
      this.playerId = '';
      this.playerName = '';
      this.resumeToken = '';
      this.hunterPrompt = false;
      this.mayorPrompt = false;
      this.roleRevealPrompt = false;
      this.loversRevealPrompt = false;
      this.pendingVote = undefined;
      this.pendingMayorVote = undefined;
      this.pendingWolfVote = undefined;
      this.roleVisible = false;
      if (this.updateConfigTimeoutId) {
        clearTimeout(this.updateConfigTimeoutId);
        this.updateConfigTimeoutId = null;
      }
    },

    updateRoom(room: RoomView) {
      // After a resume, follow the server snapshot in both directions: a lost
      // confirmation reopens the popup, one made in another tab closes it.
      const resync = this.resyncPrompts;
      this.resyncPrompts = false;

      // The role popup ends with the postReveal transition (timeout or all ready).
      const roleOpen = room.phase === 'roleReveal' && !room.phaseTransition && !room.self?.ready;
      if (resync) {
        this.roleRevealPrompt = roleOpen;
      } else if (this.room?.phase !== 'roleReveal' && roleOpen) {
        // Entering the role reveal opens the popup.
        this.roleRevealPrompt = true;
      }

      // Amor is done: every player (not only the Lovers) gets a popup so
      // nobody can tell from the table who was chosen.
      const loversOpen =
        room.phaseTransition === 'postArmor' &&
        room.loversAssigned &&
        !room.loversReveal?.youAcknowledged;
      if (resync) {
        this.loversRevealPrompt = loversOpen;
      } else if (this.room?.phaseTransition !== 'postArmor' && loversOpen) {
        this.loversRevealPrompt = true;
      }
      // A Lover left and the couple dissolved: nothing is left to confirm,
      // also if the first night has already begun.
      if (!room.loversAssigned) {
        this.loversRevealPrompt = false;
      }
      if (room.phaseTransition === 'postReveal') {
        this.roleRevealPrompt = false;
      }

      this.room = room;
      this.roomCode = room.code;
      if (!this.playerId && room.self) {
        this.playerId = room.self.id;
      }
      if (room.self?.id === this.playerId) {
        this.playerName = room.players.find((p) => p.id === room.self?.id)?.name || this.playerName;
        this.saveSession();
      }
      // Clear pending votes when server confirms
      if (room.voteState?.yourVote !== undefined && room.phase === 'day') {
        this.pendingVote = undefined;
      }
      if (room.voteState?.yourVote !== undefined && room.phase === 'mayor') {
        this.pendingMayorVote = undefined;
      }
      const currentWolfVote = this.playerId ? room.wolfVotes?.[this.playerId] : undefined;
      if (currentWolfVote !== undefined && currentWolfVote !== null) {
        this.pendingWolfVote = undefined;
      }
      // Hide the Lovers popup once the first night's Werewolves are woken.
      if (room.phase === 'night' && room.phaseStep === 'wolves') {
        this.loversRevealPrompt = false;
      }
      if (room.phase === 'lobby') {
        this.roleVisible = false;
        this.roleRevealPrompt = false;
        this.loversRevealPrompt = false;
      }
      // Sync overlay prompts from room state
      this.hunterPrompt = !!room.awaitingHunterShot;
      this.mayorPrompt = !!room.awaitingMayorSelection;
      // Clear phase-specific state
      if (room.phase !== 'day') {
        this.pendingVote = undefined;
      }
      if (room.phase !== 'mayor') {
        this.pendingMayorVote = undefined;
      }
      if (room.phase !== 'night' || room.phaseStep !== 'wolves') {
        this.pendingWolfVote = undefined;
      }
    },

    setPlayer(id: string, name: string, token: string) {
      this.playerId = id;
      this.playerName = name;
      this.resumeToken = token;
      this.saveSession();
    },

    toggleRole() {
      this.roleVisible = !this.roleVisible;
    },
  },
});
