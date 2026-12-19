import { test, expect } from '@playwright/test';
import {
  closeContexts,
  configureRoles,
  createLobbyWithPlayers,
  startGameAndReady,
  completeMayorElection,
} from './helpers';

test('host can create a new room right after closing the session', async ({ browser }) => {
  const context = await browser.newContext();
  const host = await context.newPage();
  try {
    await host.goto('/');
    await host.fill('#create-form input[name="name"]', 'Host');
    await host.click('#create-form button[type="submit"]');
    await host.waitForSelector('text=Share this code');

    await host.getByRole('button', { name: 'Close Session' }).click();
    await host.getByRole('button', { name: 'Yes, close' }).click();
    await expect(host.locator('#create-form')).toBeVisible();

    // Same tab, no reload: the landing page must work again.
    await host.fill('#create-form input[name="name"]', 'Host Again');
    await host.click('#create-form button[type="submit"]');
    await expect(host.locator('text=Share this code')).toBeVisible({ timeout: 10000 });
  } finally {
    await context.close();
  }
});

test('witch is not stuck when her poison target leaves the room', async ({ browser }) => {
  const names = ['Werewolf', 'Witch', 'Villager A', 'Villager B', 'Villager C'];
  const { contexts, pages } = await createLobbyWithPlayers(browser, names);
  const [host, witch, , , leaver] = pages;

  try {
    await configureRoles(host, {
      werewolf: 1,
      seer: 0,
      hunter: 0,
      witch: 1,
      armor: 0,
      joker: 0,
      guard: 0,
    });
    await startGameAndReady(pages);
    await completeMayorElection(host, pages);

    await host.waitForSelector('#wolf-form', { timeout: 10000 });
    await host.locator('#wolf-form select[name="target"]').selectOption({ label: names[2] });
    await host.locator('#wolf-form button[type="submit"]').click();

    await expect(witch.locator('#heal-btn')).toBeVisible({ timeout: 15000 });
    await witch.locator('#poison-select').selectOption({ label: names[4] });
    await expect(witch.locator('#poison-btn')).toBeEnabled();

    await leaver.click('#leave-room');

    // The stale choice is dropped and cannot be submitted.
    await expect(witch.locator('#poison-select')).toHaveValue('');
    await expect(witch.locator('#poison-btn')).toBeDisabled();

    // The witch can still finish her own turn.
    await witch.click('#skip-witch');
    await host.waitForSelector('h3:has-text("Night Report")', { timeout: 15000 });
  } finally {
    await closeContexts(contexts);
  }
});
