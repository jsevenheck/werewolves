import { test, expect } from '@playwright/test';
import {
  advanceToDay,
  closeContexts,
  configureRoles,
  createLobbyWithPlayers,
  getAliveNames,
  proceedToNightIfAvailable,
  startGameAndReady,
  voteAllForTarget,
  waitForDayOnAllPages,
} from './helpers';

test('day vote eliminates a player', async ({ browser }) => {
  const names = ['Host', 'Player 2', 'Player 3', 'Player 4', 'Player 5'];
  const { contexts, pages } = await createLobbyWithPlayers(browser, names);
  const [host] = pages;
  const players = pages.map((page, index) => ({ page, name: names[index] }));

  try {
    await configureRoles(host, {
      werewolf: 1,
      seer: 0,
      hunter: 0,
      witch: 0,
      armor: 0,
      joker: 0,
      guard: 0,
    });

    await startGameAndReady(pages);
    const advanceResult = await advanceToDay(host, pages);
    await waitForDayOnAllPages(pages);

    const dayPage = advanceResult.dayPage || host;
    const aliveNames = await getAliveNames(dayPage);
    expect(aliveNames.length).toBeGreaterThan(1);
    const [targetName] = aliveNames;
    if (!targetName) {
      throw new Error('Expected at least one alive player to vote out.');
    }

    await voteAllForTarget(players, targetName);
    await dayPage.waitForSelector('text=was voted out', { timeout: 10000 });

    // Host proceeds to night if game didn't end (e.g., if wolf was voted out, game ends)
    await proceedToNightIfAvailable(host);
  } finally {
    await closeContexts(contexts);
  }
});

test('a revote drops the choice of a player who is no longer a candidate', async ({ browser }) => {
  const names = ['Host', 'Player 2', 'Player 3', 'Player 4', 'Player 5'];
  const { contexts, pages } = await createLobbyWithPlayers(browser, names);
  const [host] = pages;

  try {
    await configureRoles(host, {
      werewolf: 1,
      seer: 0,
      hunter: 0,
      witch: 0,
      armor: 0,
      joker: 0,
      guard: 0,
      passiveRoles: { mayor: false },
    });
    await startGameAndReady(pages);
    // Without a wolf vote all five are alive.
    await host.click('#skip-step', { timeout: 15000 });
    await waitForDayOnAllPages(pages);

    // Host and Player 2 tie with two votes each; Player 5 voted for someone else.
    const votes = ['Player 2', 'Host', 'Host', 'Player 2', 'Player 3'];
    for (const [index, page] of pages.entries()) {
      await page.locator('#vote-form select').selectOption({ label: votes[index] });
      await page.click('#vote-submit');
    }

    const last = pages[4];
    await expect(last.locator('#vote-form')).toContainText('Revote', { timeout: 10000 });
    await expect(last.locator('#vote-form select')).toHaveValue('');
    await expect(last.locator('#vote-submit')).toBeDisabled();
    // A choice that is still valid stays.
    await expect(pages[0].locator('#vote-submit')).toBeEnabled();
  } finally {
    await closeContexts(contexts);
  }
});
