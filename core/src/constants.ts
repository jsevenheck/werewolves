const NIGHT_DELAY_MS = 3000;
const NIGHT_TO_DAY_DELAY_MS = 3000;
const DAY_TO_NIGHT_DELAY_MS = 6000;
const POST_REVEAL_DELAY_MS = 6000;
// Long enough for the narrator's "close your eyes" after the election (~6s).
const POST_MAYOR_DELAY_MS = 7000;
const POST_ARMOR_DELAY_MS = 10000;
// Max wait for every player to confirm their role popup after the game starts.
const ROLE_REVEAL_TIMEOUT_MS = 30000;
// Max wait for every player to confirm the Lovers popup after Amor chose.
const LOVERS_REVEAL_TIMEOUT_MS = 30000;
// Max time the Seer's result popup stays open before the night moves on.
const SEER_RESULT_TIMEOUT_MS = 30000;
const NIGHT_RESOLVE_DELAY_MS = 6000;
const HUNTER_SHOT_TIMEOUT_MS = 60000;
const MAYOR_SELECTION_TIMEOUT_MS = 60000;
const MAX_VISIBLE_LOGS = 8;
const MAX_PLAYER_NAME_LENGTH = 20;
const MIN_PLAYERS = 5;
// Jesus returns on this day after his death (1 = the first day that starts after it).
const JESUS_RETURN_DAYS = 3;

export {
  NIGHT_DELAY_MS,
  NIGHT_TO_DAY_DELAY_MS,
  DAY_TO_NIGHT_DELAY_MS,
  POST_REVEAL_DELAY_MS,
  POST_MAYOR_DELAY_MS,
  POST_ARMOR_DELAY_MS,
  LOVERS_REVEAL_TIMEOUT_MS,
  ROLE_REVEAL_TIMEOUT_MS,
  SEER_RESULT_TIMEOUT_MS,
  NIGHT_RESOLVE_DELAY_MS,
  HUNTER_SHOT_TIMEOUT_MS,
  MAYOR_SELECTION_TIMEOUT_MS,
  MAX_VISIBLE_LOGS,
  MAX_PLAYER_NAME_LENGTH,
  MIN_PLAYERS,
  JESUS_RETURN_DAYS,
};
