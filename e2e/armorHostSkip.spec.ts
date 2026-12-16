import { test, expect } from '@playwright/test';
import {
  closeContexts,
  configureRoles,
  createLobbyWithPlayers,
  startGameAndReady,
  completeMayorElection,
} from './helpers';

test('host can skip armor selection', async ({ browser }) => {
  const names = ['Host', 'Player 2', 'Player 3', 'Player 4', 'Player 5'];
  const { contexts, pages } = await createLobbyWithPlayers(browser, names);
  const [host] = pages;

  try {
    await configureRoles(host, {
      werewolf: 1,
      armor: 1,
      seer: 0,
      hunter: 0,
      witch: 0,
      joker: 0,
      guard: 0,
    });
    await startGameAndReady(pages);
    await completeMayorElection(host, pages);
    await host.waitForSelector('#skip-armor', { timeout: 15000 });
    await host.click('#skip-armor');
    await host.waitForSelector('h2:has-text("Night Phase")', { timeout: 15000 });
    // Without Lovers nobody gets a Lovers popup.
    for (const page of pages) {
      await expect(page.locator('#lovers-overlay')).toHaveCount(0);
    }
  } finally {
    await closeContexts(contexts);
  }
});
