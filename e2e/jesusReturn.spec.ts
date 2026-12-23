import { test, expect, type Page } from '@playwright/test';
import {
  closeContexts,
  configureRoles,
  createLobbyWithPlayers,
  proceedToNight,
  startGameAndReady,
} from './helpers';

const killAtNight = async (wolf: Page, victim: string, day: number) => {
  await wolf.locator('#wolf-form select[name="target"]').selectOption({ label: victim });
  await wolf.locator('#wolf-form button[type="submit"]').click();
  await expect(wolf.getByRole('heading', { name: `Day ${day}`, exact: true })).toBeVisible({
    timeout: 15000,
  });
};

const abstainAll = async (pages: Page[]) => {
  for (const page of pages) {
    await page.locator('#vote-form select[name="target"]').selectOption('__abstain__');
    await page.click('#vote-submit');
  }
};

test('Jesus returns on the third day and keeps the game open', async ({ browser }) => {
  // E2E deals the roles in config order; the Mayor is off so that only Jesus stops the parity.
  const names = ['Werewolf', 'Jeshua', 'Villager A', 'Villager B', 'Villager C'];
  const { contexts, pages } = await createLobbyWithPlayers(browser, names);
  const [host, jesus, a, b, c] = pages;

  try {
    await configureRoles(host, {
      werewolf: 1,
      seer: 0,
      hunter: 0,
      witch: 0,
      armor: 0,
      joker: 0,
      jesus: 1,
      passiveRoles: { mayor: false },
    });
    await startGameAndReady(pages);

    await killAtNight(host, 'Jeshua', 1);
    await expect(jesus.locator('.player-card.dead')).toContainText('Returns on day 3');
    await expect(jesus.locator('text=you return on day 3')).toBeVisible();
    await expect(jesus.locator('#vote-form')).toHaveCount(0);
    await abstainAll([host, a, b, c]);
    await proceedToNight(host);

    await killAtNight(host, 'Villager A', 2);
    // The other dead player follows the night, the waiting Jesus does not.
    await expect(a.locator('text=Wolves chose to attack Villager A')).toBeVisible();
    await expect(jesus.locator('text=Wolves chose to attack Villager A')).toHaveCount(0);
    await abstainAll([host, b, c]);
    await proceedToNight(host);

    // Werewolf against Villager C would be parity, but Jesus is back this morning.
    await killAtNight(host, 'Villager B', 3);
    await expect(c.locator('#jesus-returned')).toContainText('Jeshua');
    await expect(c.locator('.player-card:not(.dead)', { hasText: 'Jeshua' })).toContainText(
      'Jesus'
    );
    for (const page of [jesus, c]) {
      await page.locator('#vote-form select[name="target"]').selectOption({ label: 'Werewolf' });
      await page.click('#vote-submit');
    }
    await host.locator('#vote-form select[name="target"]').selectOption('__abstain__');
    await host.click('#vote-submit');
    await expect(jesus.locator('h2:has-text("Game Over")')).toBeVisible();
    await expect(jesus.locator('text=All Werewolves are dead.').first()).toBeVisible();
  } finally {
    await closeContexts(contexts);
  }
});
