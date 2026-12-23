# Game Specification

This document describes the game rules, data model, and phase flow for the Werewolves game.

## Overview

Werewolves is a social deduction game where:

- **Werewolves** secretly kill a villager each night
- **Villagers** vote to eliminate suspects during the day
- Special roles (Seer, Witch, Hunter, Guard, etc.) have unique abilities
- Game ends when all Werewolves are dead (village wins), the Werewolves outnumber the rest or reach
  parity without village counterplay (Werewolves win), the Joker is voted out (Joker wins), a mixed
  Lover couple outnumbers everyone else (Lovers win) or nobody is left (draw); see
  [win-conditions.md](win-conditions.md)

## Data Model

### Player

- `id`: string player id.
- `socketId`: string or null active socket id for reconnect.
- `resumeToken`: random token required to resume a session (stored client-side).
- `name`: display name shown to others.
- `role`: enum (`werewolf`, `seer`, `hunter`, `witch`, `armor`, `joker`, `guard`, `harlot`, `jesus`, `villager`).
- `team`: derived team id for win logic (`wolves`, `village`, `neutral`). Joker players are
  `neutral`; the `winner.team` can also be `joker` (Joker voted out), `lovers`
  (a mixed couple outnumbers everyone else) or `draw` (nobody is left);
  `winner.coWinner` marks a shared village + Lovers win. See
  [win-conditions.md](win-conditions.md).
- `alive`: boolean.
- `connected`: boolean for reconnect tracking.
- `ready`: boolean for role-reveal readiness.
- `isHost`: boolean for the original host/owner (used to reclaim host on reconnect; UI uses `hostId`).
- `seerResult`: last inspection result for seer UI (name + alignment).

### Room

- `code`: 4-character join code (uppercase letters and digits without look-alikes such as O/0).
- `phase`: enum (`lobby`, `roleReveal`, `mayor`, `armor`, `night`, `day`, `ended`).
- `phaseStep`: helper for night substeps (`wolves`, `seer`, `witch`, `guard`, `harlot`, `resolve`, `transition`).
- `dayCount`: starts at 0, increments at each day phase.
- `players`: map playerId -> Player.
- `hostId`: acting host id (may switch on disconnect; reverts to owner when they reconnect).
- `roleConfig`: counts for each special role; villagers fill remainder automatically.
- `minPlayers`: minimum players before start (fixed at 5).
- `passiveRoleConfig`: `{ mayor: boolean }` feature toggles for passive roles.
- `discussionTimerSeconds`: configurable lobby setting (default 60; 0 in E2E) for the forced discussion period after each night before day voting opens.
- `discussionEndsAt`: timestamp (ms) when the day discussion lock lifts and voting opens, or null when inactive.
- `mayorId`: playerId of the current Mayor (null before election).
- `awaitingMayorSelection`: playerId awaiting a mayor succession pick, or null.
- `mayorSelectionQueue`: queue of mayor succession prompts.
- `mayorSelectionTimer`: timeout for mayor succession (60 seconds; auto-selects random alive player on timeout).
- `mayorSelectionEndsAt`: timestamp for the succession countdown (sent only to the dying Mayor), or null.
- `lovers`: `{aId, bId}` or null.
- `witchState`: `{healAvailable: boolean, poisonAvailable: boolean}`.
- `guardedTarget`: player protected by guard this night, or null.
- `lastGuardedTarget`: player protected by guard last night (for consecutive protection rule), or null.
- `guardActed`: boolean, true if guard has submitted protection this night.
- `harlotVisitedTarget`: player visited by harlot this night, or null.
- `harlotActed`: boolean, true if harlot has submitted a visit this night.
- `lastHarlotVisitedTarget`: player the harlot visited last night (null if she stayed home or did not act), for the consecutive visit rule; sent only to the harlot.
- `jesusReturnDay`: day on which Jesus returns, or null. Set at his first death to
  `dayCount + JESUS_RETURN_DAYS` (3) and kept afterwards, so he returns only once. Sent to
  every player (his death already revealed the role).
- `wolfVotes`: map playerId -> targetId (undefined = not voted yet; null only as the host-skip
  marker for a Werewolf who had not voted, never as a player's vote).
- `wolfTarget`: chosen target after wolf vote resolves.
- `healedTarget`: player healed by Witch (usually wolf target), or null.
- `poisonTarget`: player poisoned by Witch, or null.
- `seerActed`: boolean, true once the Seer has inspected this night.
- `seerAwaitingDismiss`: boolean, true after seer submits inspect and before they dismiss the result overlay (at most 30s); phase does not advance to witch while this is true.
- `seerResultTimer` / `seerResultEndsAt`: 30s timeout of the Seer's result overlay, or null.
- `voteState`: `{votes: map playerId -> targetId|null|undefined, revoteFromTie: array|null}`.
- `pendingDeaths`: queue of `{playerId, reason}` awaiting resolution.
- `logs`: array of structured entries for UI recap (`{ts, text, publicText, message?, publicMessage?}`).
  `message`/`publicMessage` contain a stable localization key + params so the client can
  translate the log; legacy `text`/`publicText` remains for backward compatibility.
  `deadOnly`: when true, the entry is only shown to dead spectators (and to everyone
  once the game ends); alive players never see it. Used for night-action narration so
  dead players can follow who did what, mirroring in-person spectating. Exception: a dead
  Jesus who still returns does not see them.
- `lastNightDeaths`: array of `{name, role}` announced in the day report.
- `lastDayDeaths`: array of `{name, role}` announced after day vote.
- `lastDayMessage`: string or null (used when no one is eliminated).
- `lastDayMessageI18n`: optional localized message key + params for `lastDayMessage`.
- `awaitingHunterShot`: playerId awaiting a hunter shot, or null.
- `hunterShotEndsAt`: timestamp for hunter shot timeout UI, or null.
- `hunterShotTimer`: timeout for hunter shot (60 seconds; auto-skips if no target selected).
- `hunterShotQueue`: queue of hunter death events awaiting shot prompts.
- `roleRevealEndsAt`: timestamp when the role popup at game start times out, or null (also cleared
  when the game ends).
- `loversAcknowledged`: players who confirmed the Lovers popup during `postArmor`.
- `loversRevealEndsAt`: timestamp when the Lovers popup times out (Amor's choice + 30s), or null. It stays
  set until the first night starts (or the game ends), also after a Lover left and the popup
  closed, because the narrator's minimum pause is measured from it.
- `phaseTransition`: pending phase transition kind (`postReveal`, `postMayor`, `postArmor`, `nightToDay`, `dayToNight`) or null.
- `nextNightStep`: when `phaseStep` is `transition`, the next step to enter.
- `transitionTimer`: timeout for night-step transitions; during `postArmor` also the minimum pause
  before the first night when everyone confirmed the Lovers popup early.
- `phaseTimer`: timeout for phase transitions (postReveal/postMayor/postArmor/nightToDay/dayToNight).
- `dayVoteResolved`: boolean, true after day vote resolves and all pending actions are done.
- `winner`: `{team: 'village' | 'wolves' | 'joker' | 'lovers' | 'draw', coWinner?: 'lovers', reason, reasonMessage?}` when ended (`coWinner` marks the shared village + Lovers win).
  `reasonMessage` is an optional localization key + params for the winner reason.
- `createdAt`: timestamp when room was created.
- `lastActivityAt`: timestamp of last room activity (updated on each broadcast; used for automatic cleanup).

## Phase Engine Pseudocode

```
loop:
  switch phase:
    lobby:
      host config roles; on start validate counts
      everyone else sees the setup read-only and live: every role in the host's
      order with its count (unused roles are listed with 0, greyed out) and every passive
      role with On / Off
      (counts include a connected-check: start is blocked while any player
      is disconnected, so no one is silently locked out of role assignment)
      assign roles randomly; set phase=roleReveal
    roleReveal:
      send each player role; wolves get list of other wolves (private UI fields)
      every player gets a role popup right away; its "Got it" sends markReady
      (there is no separate Ready/Continue screen any more)
      the game continues (postReveal) as soon as every CONNECTED player is
        ready, or after 30 seconds (ROLE_REVEAL_TIMEOUT_MS) at the latest;
        disconnecting/leaving players never block it
      after a reconnect the popup reopens only for players not ready yet
      note: player role tags are shown on the cards for the viewer's own role,
        for players who are already dead, and for everyone once the game ends
        (phase='ended'). Living players' roles remain hidden during the game, except
        a returned Jesus, whose death had already revealed him.
      if passiveRoleConfig.mayor -> go phase=mayor
      else -> go phase=armor if armor alive else startNight (phase=night, step='wolves')
    mayor:
      collect votes from alive players to elect the Mayor
      if tie: revote among tied candidates
      if tie again: choose random among tied candidates
      the host may end the election early (button or skip) only while more than half of
        the living players have not voted; the votes cast decide (at least one vote is
        needed, so the button is hidden at 0 votes)
      once mayor elected -> go phase=armor if armor alive else startNight (phase=night, step='wolves')
    armor:
      wait for armor player to choose two targets
      a mixed couple that already outnumbers everyone else (players left earlier)
        wins at once: no Lovers popup, no first night
      set lovers; notify both
      host may skip armor if the player is offline or unresponsive
      schedule transition to night (postArmor)
      postArmor: if Lovers were chosen, EVERY player gets a popup (so nobody
        can tell from the table who was chosen): Lovers see their partner's
        name and the shared-fate / mixed-couple rule (a mixed couple wins once
        it outnumbers everyone else), everyone else sees "you are not in love".
        "Got it" sends `acknowledgeLovers`; the first night starts once every
        CONNECTED player confirmed, but no earlier than POST_ARMOR_DELAY_MS
        (~10s, 0 in E2E) after Amor's choice so the narrator's instruction is
        not cut off, and at the latest after 30 seconds (LOVERS_REVEAL_TIMEOUT_MS;
        also 30s in E2E, so the E2E specs confirm the popup on every page). When that minimum pause ends the quorum is checked again: a
        player who came back unconfirmed keeps the popup open until all
        confirmed or the 30 seconds are over.
        Disconnected/leaving players never block it; the host can still skip.
        A Lover leaving dissolves the couple: the popup closes for everyone and
        the night starts after the minimum pause. Amor leaving after the choice
        keeps the running popup. After a resume the popup follows the server
        state (open if not confirmed yet, closed if confirmed, e.g. in another
        tab). The popup closes on "Got it" or when the Werewolves are woken; the
        partner also stays on the role card.
        Without Lovers (Amor skipped, or a Lover left) postArmor keeps its ~10s
        delay; the narrator plays the "everyone close your eyes" clip and the
        transition screen says the same ("keep your eyes closed").
        Without Lovers the Lovers popup never opens; a dissolved couple closes it
        at once, also if the first night has already begun.
    night (step machine):
      if step='wolves':
        collect werewolf votes; every vote names a living non-Werewolf (no abstaining)
        locked once every CONNECTED living Werewolf voted and at least one vote exists:
          a disconnected Werewolf does not block the others (checked again when a
          Werewolf's connection is lost after the grace period); with no vote at all
          (e.g. the only Werewolf is offline) the night waits for a return or the host;
          a vote cast before its Werewolf went offline keeps counting (leaving the game
          removes it)
        once locked, compute target using majority (ties random)
        if host skipped wolf step, the votes cast count; without any vote no-kill
          (wolfTarget = null)
        store `wolfTarget` and advance to step='seer'
      if step='seer':
        if seer alive:
          wait for inspect -> respond privately with result
          seer sees a full-screen result overlay (name + alignment); seerAwaitingDismiss=true
          phase does NOT advance until seer dismisses via seerContinue event ("Got it!" button),
            at most 30s (SEER_RESULT_TIMEOUT_MS): then the overlay closes and the night moves on;
            the countdown (`seerResultEndsAt`) is sent only to the Seer
          if seer disconnects while awaiting dismiss -> auto-advance after grace period;
            the same immediately when her socket joins or creates another room
          if host skips step -> seerAwaitingDismiss reset, advance immediately
          if seer leaves -> seerAwaitingDismiss reset, advance immediately
        advance step='witch'
      if step='witch':
        if witch alive:
          show wolves' target; let witch save and/or poison (each potion once per game;
            both may be used in the same night)
          button shows 'Continue' after using any potion, otherwise 'Skip'
          update potion flags
        advance step='guard'
      if step='guard':
        if guard alive:
          wait for guard to select a target to protect
          guard cannot protect same player two nights in a row
          guard cannot protect themselves
        advance step='harlot'
      if step='harlot':
        if harlot alive:
          wait for harlot to select a player to visit, or herself to stay home
          she cannot visit the same player two nights in a row (rejected with
            server.errors.cannotVisitSame); staying home is always allowed and
            does not lock anyone for the next night
          away from home (visited someone else): a wolf attack on the harlot
            finds an empty house and fails (the Witch's poison still hits her)
          at home: a wolf attack kills her as usual
          harlot death: if wolves successfully kill the player the harlot visited
            (i.e. the kill was not blocked by heal or guard), the harlot also dies
          note: visiting a werewolf directly does NOT cause harlot death
        advance step='resolve'
      delays:
        - night step transitions: ~3s
        - postReveal: ~6s
        - postMayor: ~7s (room for the narrator's "close your eyes")
        - postArmor: ~10s, or up to 30s waiting for the Lovers popup; even when
          everyone confirmed early, the first night starts no earlier than ~10s
          after Amor's choice so the narrator's Lovers instruction is not cut off
        - night_resolve: ~6s
        - nightToDay: ~3s
        - dayToNight: ~6s
      (E2E mode sets these delays to 0)
      host may skip current step if a player is offline or unresponsive
      if step='resolve':
        apply wolf target unless healed, guarded, or the harlot away from home -> queue death
        if wolf kill succeeds and harlot visited the wolf target, queue harlot death
        apply poison death (if any) unless guarded -> queue death
        NOTE: Guard protection intentionally blocks BOTH wolf kills AND poison.
              This is by design — the guard's protection is absolute for that night.
        process queued deaths with `resolveDeaths()`
        increment day count, update phase='day', reset votes
        if jesusReturnDay is this day and Jesus is still dead -> he is alive again (public log and
          a line in the night report); see "Jesus" below
    day:
      announce deaths to all
      collect votes from alive players
      a configurable `discussionTimerSeconds` countdown runs first (default 60s);
        day voting (`submitDayVote` / `hostFinalizeDayVote`) is rejected until it
        elapses, so players can discuss before anyone votes. 0 disables the lock.
      abstain requires explicit selection; a vote is null (abstain) or a living player's
        id, anything else (no selection, empty string, unknown id) is rejected;
        majority abstain -> no elimination
      if tie:
        if mayor (alive, any role) voted for a tied candidate: mayor's vote
          counts double (+1 to their candidate) and that candidate is
          eliminated, even without a simple majority (2-2-2 -> 3-2-2).
          If the doubled tally still ties, fall through to the revote.
        else set revote list + reset votes limited to tied players
          (also when the mayor voted for a candidate outside the tie)
      if tie again:
        if mayor voted for a tied candidate: same mayor rule
        else choose random among tied players
      simple majority required (unless the mayor broke a tie, see above):
        the leading candidate must hold more than
        half of the non-abstaining votes that counted toward resolution;
      explicit abstentions do not count toward either side. A strict
      majority of abstentions always skips the day, including when the host
      ends voting early; players who have not voted yet count as abstaining
      for that early-resolution check. The host may only end voting early
      while more than half of the living players have not voted yet (the
      "End voting" button is shown only then); otherwise the remaining votes
      could still decide the day. The same limit applies to ending the Mayor
      election early (button and host skip). Otherwise the day is skipped (no
      elimination, no revote).
      once winner target established:
        if role(target)=='joker':
          set winner='joker' and end game first (clear pending hunter/mayor
          prompts and timers), then queue the joker death and resolveDeaths()
          so lover heartbreak is still recorded; no Hunter/Mayor prompt opens
          and no other team is ever announced
        else:
          kill target, resolveDeaths()
          after all actions complete (hunter shots, then mayor successions
          unless the game is already decided):
            set dayVoteResolved=true
            host must click 'Proceed to Night' button to continue
            button only appears after all pending actions are resolved
          if game not ended -> host triggers dayToNight transition

resolveDeaths():
  while queue not empty:
    pop (playerId, reason)
    if already dead continue
    mark dead, append log
    set public log to reveal victim + role only
    if role is jesus and jesusReturnDay is null -> jesusReturnDay = dayCount + 3
    if role is hunter -> add to hunterShotQueue (only queued; the prompt starts after
      the whole chain incl. heartbreak has resolved, see below)
    if player is mayorId -> add to mayorSelectionQueue (only queued; the succession starts after
      the chain and every Hunter shot, also one fired by a Hunter at another Hunter, and only
      if the game is not decided yet, see below)
    if player is lover -> enqueue other lover death reason='died of heartbreak'
  if nobody is alive after the chain -> endGame('draw') at once (no Hunter shot
    or Mayor succession prompt without possible targets)
  otherwise, if no Hunter shot is running, start the next queued Hunter shot
    (60s timeout)
  after queue empty check win conditions (skipped while a Hunter shot is
  pending; checked again once it finishes; before a Mayor succession starts,
  a decided game ends without it). The full rules (order of the checks, Lovers,
  Witch exception, counterplay at parity, shared win, examples) are in
  [win-conditions.md](win-conditions.md).
  endGame clears every pending Hunter/Mayor prompt and timer.

Jesus (village, no action, at most one per game):
  returns at the start of the third day after his first death, whatever killed him:
    dead in the first night (dayCount 0) -> back on day 3; voted out on day 1 -> back on day 4,
    so he always misses exactly two days
  until then he is dead: no vote, no target, and his death triggers the usual chain
    (Mayor succession, a Lover's heartbreak); neither the office nor the Lover comes back
    (on his return the couple is dissolved)
  unlike other dead players he sees no deadOnly / private logs while he waits, because he
    would take the night's secrets back into the game
  after the return his role stays visible to everyone (his death had revealed it)
  his second death is final; from then on he is a normal dead spectator
  leaving or being kicked while dead cancels the return
  win conditions while he waits: see win-conditions.md, "Jesus on his way back"

HunterShot(targetId):
  wake the village with a public event before showing the hunter prompt
  enqueue death for target
  resolveDeaths()
  if no response within 60 seconds (30 seconds in E2E mode), or the host skips it:
    no shot; continue with the next queued Hunter, then a queued Mayor
    succession, then resume game flow

MayorSuccession(newMayorId):
  the dying Mayor's popup shows a countdown until the timeout
  set mayorId to newMayorId
  resume game flow
  if no response within 60 seconds (30 seconds in E2E mode):
    randomly select an alive player as new mayor and resume game flow

onPlayerDisconnect(playerId):
  5-second grace period before marking connected=false (absorbs brief mobile interruptions)
  socket index is removed immediately; player state and broadcast are delayed
  if the player reconnects within 5 seconds the pending timer is cancelled — no disconnect is recorded
  after grace period: mark connected=false; keep state for reconnection
  if player was host -> assign acting host to another connected player (if any)

onCloseSession(hostId):
  only the acting host may close the session
  cancel all pending reconnect grace timers for players in the room
  emit `roomClosed` to all connected clients so they can reset and clear their session
  disconnect all player sockets
  delete the room so fresh joins are possible

onRestartGame(hostId):
  only the acting host, only once the game has ended
  back to phase='lobby' with the same players and the same role setup; everything of the
  last game is reset (roles, Mayor, Lovers, potions, locks, Jesus' return, logs, winner)

onPlayerKick(hostId, targetId):
  only allowed during lobby phase
  only the acting host may kick; host cannot kick themselves
  target player's client receives `kicked` (message, back to the start page, session
    cleared), then its socket is disconnected immediately
  target is removed from the room entirely (same cleanup as onPlayerLeave in lobby)
  remaining players receive a broadcast with the updated room state

onAdminKickPlayer(roomCode, targetId):
  admin-only (socket.data.adminToken === true, verified at handshake against WEREWOLVES_ADMIN_TOKEN)
  works in ANY phase (lobby, night, day, ended)
  can kick any player, including the host and the last remaining player
  target client receives `kicked`, its socket is disconnected, player record removed, host fallback applied
  a localized 'kicked' log entry is added; admins never appear in room.players
  in a running game the player is removed like one who left (same cleanup as
    leaveRoom): Lovers dissolved, targets/votes/prompts cleared, votes, night
    steps and popup quorums re-evaluated, winner checked (same for the host
    mid-game kick)
  if the kick empties the room (0 players left), the room is torn down
    immediately: admin observers receive roomClosed, the room is deleted

onAdminCloseRoom(roomCode):
  admin-only; works in ANY phase
  deletes the room entirely: cancels pending disconnect grace timers,
    emits roomClosed to every connected player and disconnects them,
    emits roomClosed to admin observers (and removes them from the
    observer registry), then deletes the room
  analogous to the host closeSession event but callable by an admin
    from the admin detail view (red 'Close Session' button)

onHostMidGameKickPlayer(roomCode, playerId, targetId):
  admin-only AND host-only (room.hostId === playerId; playerId is the host's own player id)
  works in ANY phase; intended for removing a disrupting player mid-game
  the host's regular player socket has no admin token, so the host UI lazily
    opens a short-lived admin socket (useHostAdminKick) to emit this event
  host cannot kick themselves (playerId === targetId is rejected)
  same teardown as onAdminKickPlayer (socket disconnect, host fallback, localized log)

AdminObserver:
  an admin socket may register as a read-only observer of one room via adminJoinRoom
  observers are NOT players: not in room.players, no self, cannot vote/act/be targeted
  they receive sanitized roomUpdate events built by buildAdminRoomView on every room
    broadcast (live, like the players), which strips
    self, all player.role, mayorId, seerResult, witchState, wolfVotes, wolfPeers,
    wolfIds, guardedTarget, harlotVisitedTarget, lastGuardedTarget,
    lastHarlotVisitedTarget, loverName, loversKnown, and
    Hunter/Mayor identity (only boolean *Pending flags remain); logs are the public
    versions a living player sees (no private names, no deadOnly entries)
  adminLeaveRoom (or disconnect) removes the observer mapping
  one socket observes at most one room at a time

onPlayerLeave(playerId):
  remove player from the room entirely (not just disconnect)
  if room is in lobby phase -> simply remove and broadcast
  if room is mid-game:
    - clean up stale votes targeting the departed player (day votes)
    - actions already fixed for this night stay in effect: the Werewolves' attack, the
      Witch's poison and the Guard's protection (only the Guard's "not twice in a row"
      memory goes with them); targets that point to the departed player are cleared,
      incl. the Harlot's visit (she then counts as at home tonight) and the Guard's /
      Harlot's "not twice in a row" lock on them
    - a departed Mayor leaves the office empty: no succession and no new election
      (also when they leave right after the Mayor election)
    - remove departed player's own wolf/day vote entries and every wolf/day vote on them
      (those voters choose again)
    - remove player from revoteFromTie list if present
    - if night phase -> finalize the wolf vote once every connected living Werewolf voted and
      at least one vote exists
    - if night phase and active step belongs to departed player (seer/witch/guard/harlot) -> advance to next night step
    - if day phase and all remaining alive players have voted -> resolve day vote (before the
      win check, so its outcome, e.g. a Joker voted out, counts); same for a complete Mayor election
    - if departed player was awaiting hunter shot -> clear timer/prompt and process next queued hunter or resume flow
    - if departed player was awaiting mayor succession -> clear timer/prompt and continue mayor/hunter queue flow
      (random mayor auto-selection only happens on mayor-selection timeout)
    - check win conditions after all cleanup (waits for a pending Hunter shot or an
      already fixed night attack; see win-conditions.md, "When the check runs")
  if room becomes empty -> stop resolution and broadcast (room lifecycle cleanup handles eventual deletion)

onPlayerResume(roomCode, playerId, resumeToken):
  if resumeToken missing or mismatched -> reject
  mark connected=true
  if player is original host -> set acting host back to owner

## Room Lifecycle & Cleanup

Rooms are automatically cleaned up to prevent memory leaks:
- **Ended games**: Deleted 1 hour after the game ends (phase='ended')
- **Empty rooms**: Deleted immediately when the last player is removed
  (via admin kick, host mid-game kick, or a player leaving). Admin
  observers of such a room receive `roomClosed` and are returned to the
  room list. As a safety net, the hourly cleanup pass also reaps any
  0-player room it finds.
- **Idle rooms**: Deleted after 24 hours of inactivity if:
  - Room is still in lobby phase, OR
  - All players are disconnected
- **Activity tracking**: `lastActivityAt` timestamp updates on every room broadcast
- **Cleanup interval**: Runs every hour to check and remove stale rooms
```

## Narrator Audio (Locale-Aware)

The narrator is locale-aware. It reads the active UI language from
`i18n.global.locale.value` and resolves audio clips in this order:

1. `${assetsBasePath}/${locale}/custom/${key}.mp3` (locale custom override)
2. `${assetsBasePath}/${locale}/${key}.mp3` (locale default override)
3. `${assetsBasePath}/custom/${key}.mp3` (locale-agnostic custom)
4. `${assetsBasePath}/${key}.mp3` (locale-agnostic default)
5. Bundled clip for the active locale (e.g. `/en/${key}.mp3`)
6. Bundled English clip as final fallback

Locale is `'en'` or `'de'` — matching the supported languages in
`ui-vue/src/i18n/types.ts`. When the UI language changes, the narrator
drops its Howl cache so the next clip resolves from the new locale; the
currently-playing clip is left to finish (no abrupt cut), while an old-locale
clip that is still loading is cancelled before it can start.

Which clip plays is derived from the room state alone
(`computeNarrationKey` in `ui-vue/src/utils/narrator.ts`), checked in this
order; the same key twice in a row plays only once:

| Room state                                                     | Clip                                                                                                                        | What it says (gist)                                                              |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `phase='ended'`                                                | `ended_<team>` (`village`, `wolves`, `lovers`, `joker`, `draw`), else `ended`; `ended` also for the Werewolf-vs-Hunter draw | who won                                                                          |
| a Hunter shot is pending (day or night)                        | `hunter`                                                                                                                    | Hunter fell, everyone open eyes, Hunter chooses                                  |
| a Mayor succession is pending                                  | `mayorSuccession`                                                                                                           | Mayor died and picks a successor                                                 |
| `postReveal` with Mayor enabled                                | silent                                                                                                                      | the Mayor clip follows                                                           |
| `postReveal` without Mayor                                     | `postReveal`                                                                                                                | close your eyes                                                                  |
| `postMayor`                                                    | `night`                                                                                                                     | everyone close your eyes (the election was eyes-open; Amor/Werewolves come next) |
| `postArmor` with Lovers                                        | `postArmor`                                                                                                                 | everyone open eyes, check the Lovers popup, close again                          |
| `postArmor` without Lovers (Amor skipped, or a Lover left)     | `night`                                                                                                                     | everyone keep your eyes closed                                                   |
| `dayToNight`                                                   | `dayToNight`                                                                                                                | night falls, close your eyes                                                     |
| `nightToDay`                                                   | silent                                                                                                                      | the `day` clip follows                                                           |
| night step `wolves`/`seer`/`witch`/`guard`/`harlot`            | `night_<step>`                                                                                                              | that role wakes up                                                               |
| night `transition` / `resolve`                                 | silent                                                                                                                      | pacing only                                                                      |
| `day` before the vote is resolved                              | `day`                                                                                                                       | discuss, then vote                                                               |
| `day` after the vote (and any Hunter/Mayor follow-up) resolved | silent                                                                                                                      | so `day` is not replayed                                                         |
| `lobby`, `roleReveal`, `mayor`, `armor`                        | same-named clip                                                                                                             |                                                                                  |

Async audio loads are request-ordered, so a clip from an older room state
cannot start after a newer cue.

All bundled clips (EN and DE) are MP3, 44.1 kHz, mono, 128 kbit/s and
loudness-normalized (`loudnorm=I=-18:LRA=7:TP=-1.5`). The newer English clips
were synthesized to approximate the original English voice, so they can sound
slightly different from the older ones.

Bundled clips live in:

- `ui-vue/src/assets/audio/en/` (English)
- `ui-vue/src/assets/audio/de/` (German)

German source text and voice settings are versioned in
`ui-vue/src/assets/audio/scripts.de.json`; regenerate the complete normalized
set with `uv run tools/generate-german-narrator.py` (requires `ffmpeg`). To add
another locale clip manually, use the same filename as the English one. Vite
picks it up at build time via
`import.meta.glob`. No code change required.
