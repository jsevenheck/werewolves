import { test, expect, type Page } from '@playwright/test';
import {
  closeContexts,
  configureRoles,
  createLobbyWithPlayers,
  startGameAndReady,
} from './helpers';

// Long German texts and names on small phones (landscape and portrait).
test('the Lovers popup can be confirmed on small screens with long names', async ({ browser }) => {
  const names = ['MaximilianAlexander', 'KonstantinFriedrich', 'Player 3', 'Player 4', 'Player 5'];
  const { contexts, pages } = await createLobbyWithPlayers(browser, names);
  const [host] = pages;

  try {
    await configureRoles(host, {
      werewolf: 1,
      seer: 0,
      hunter: 0,
      witch: 0,
      armor: 1,
      joker: 0,
      guard: 0,
      passiveRoles: { mayor: false },
    });
    await startGameAndReady(pages);

    let armorPage: Page | null = null;
    await expect
      .poll(
        async () => {
          for (const page of pages) {
            if (await page.locator('#armor-form').isVisible()) armorPage = page;
          }
          return armorPage !== null;
        },
        { timeout: 15000 }
      )
      .toBe(true);
    const form = (armorPage as unknown as Page).locator('#armor-form');
    await form.locator('select[name="loverA"] option').nth(2).waitFor({ state: 'attached' });
    const options = (await form.locator('select[name="loverA"] option').allTextContents()).map(
      (option) => option.trim()
    );
    // Link the two long names when Amor can choose them.
    const loverA = options.includes(names[0]) ? names[0] : options[1];
    const loverB = options.includes(names[1]) ? names[1] : options[2];

    for (const [index, page] of pages.entries()) {
      await page.getByRole('combobox', { name: 'Language' }).selectOption('de');
      await page.setViewportSize(
        index % 2 ? { width: 360, height: 640 } : { width: 568, height: 320 }
      );
    }
    await form.locator('select[name="loverA"]').selectOption({ label: loverA });
    await form.locator('select[name="loverB"]').selectOption({ label: loverB });
    await form.locator('button[type="submit"]').click();

    for (const page of pages) {
      const overlay = page.locator('#lovers-overlay');
      await expect(overlay).toBeVisible({ timeout: 10000 });
      // The panel never gets wider than the screen (long names wrap).
      const panel = await overlay.locator('.role-reveal-panel').boundingBox();
      const width = page.viewportSize()?.width ?? 0;
      expect((panel?.x ?? 0) + (panel?.width ?? 0)).toBeLessThanOrEqual(width);
      await page.locator('#lovers-confirm-btn').click({ timeout: 5000 });
      await expect(overlay).toBeHidden();
    }
  } finally {
    await closeContexts(contexts);
  }
});
