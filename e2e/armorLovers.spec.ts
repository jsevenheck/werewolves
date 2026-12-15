import { test, expect, type Page } from '@playwright/test';
import {
  closeContexts,
  configureRoles,
  createLobbyWithPlayers,
  startGameAndReady,
  completeMayorElection,
} from './helpers';

test('armor can link two lovers', async ({ browser }) => {
  const names = ['Werewolf', 'Armor', 'Lover A', 'Lover B', 'Villager'];
  const { contexts, pages } = await createLobbyWithPlayers(browser, names);
  const [host] = pages;

  const waitForArmorForm = async () => {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      for (const page of pages) {
        const form = page.locator('#armor-form');
        try {
          if ((await form.count()) && (await form.isVisible())) {
            return page;
          }
        } catch {
          // Ignore closed pages.
        }
      }
      await host.waitForTimeout(200);
    }
    throw new Error('Armor form did not appear on any page.');
  };

  const revealRoleCard = async (page: Page) => {
    const toggle = page.locator('#toggle-role');
    await toggle.waitFor({ state: 'visible', timeout: 10000 });
    const label = (await toggle.textContent())?.toLowerCase() || '';
    if (label.includes('reveal')) {
      await toggle.click();
    }
  };

  const waitForOptions = async (page: Page, selector: string, minCount: number) => {
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      const count = await page.locator(selector).count();
      if (count >= minCount) {
        return;
      }
      await page.waitForTimeout(100);
    }
    throw new Error(`Expected at least ${minCount} options for ${selector}.`);
  };

  try {
    await configureRoles(host, {
      werewolf: 1,
      seer: 0,
      hunter: 0,
      witch: 0,
      armor: 1,
      joker: 0,
      guard: 0,
    });

    await startGameAndReady(pages);

    await completeMayorElection(host, pages);

    const armorPage: Page = await waitForArmorForm();
    const loverASelect = armorPage.locator('#armor-form select[name="loverA"]');
    const loverBSelect = armorPage.locator('#armor-form select[name="loverB"]');
    await waitForOptions(armorPage, '#armor-form select[name="loverA"] option', 3);
    await waitForOptions(armorPage, '#armor-form select[name="loverB"] option', 3);

    const options = (await loverASelect.locator('option').allTextContents()).map((text) =>
      text.trim()
    );
    const loverAName = options[1] || '';
    const loverBName = options[2] || '';
    expect(loverAName).not.toBe('');
    expect(loverBName).not.toBe('');
    expect(loverAName).not.toBe(loverBName);

    await loverASelect.selectOption({ index: 1 });
    await loverBSelect.selectOption({ index: 2 });
    await armorPage.locator('#armor-form button[type="submit"]').click();

    await expect(host.locator('text=Two players are now Lovers.')).toBeVisible();
    // Everyone confirms the Lovers popup (it covers the role card).
    for (const page of pages) {
      await page.locator('#lovers-confirm-btn').click();
    }
    const pageByName = new Map(names.map((name, index) => [name, pages[index]]));
    const loverAPage = pageByName.get(loverAName);
    const loverBPage = pageByName.get(loverBName);
    expect(loverAPage).toBeTruthy();
    expect(loverBPage).toBeTruthy();

    await revealRoleCard(loverAPage as Page);
    await revealRoleCard(loverBPage as Page);
    await expect((loverAPage as Page).locator('.role-card')).toContainText(`Lover: ${loverBName}`);
    await expect((loverBPage as Page).locator('.role-card')).toContainText(`Lover: ${loverAName}`);
  } finally {
    await closeContexts(contexts);
  }
});

test('every player gets the Lovers popup and the night waits for all confirmations', async ({
  browser,
}) => {
  const names = ['Host', 'Player 2', 'Player 3', 'Player 4', 'Player 5'];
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

    // Amor links the first two players offered.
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
    const options = await form.locator('select[name="loverA"] option').allTextContents();
    const [loverA, loverB] = [options[1].trim(), options[2].trim()];
    await form.locator('select[name="loverA"]').selectOption({ label: loverA });
    await form.locator('select[name="loverB"]').selectOption({ label: loverB });
    // A keyboard user elsewhere had the focus on the language switcher before the popup.
    const keyboardPage = pages.slice(0, -1).find((page) => page !== armorPage) as Page;
    await keyboardPage.locator('#language-switcher-select').focus();
    await form.locator('button[type="submit"]').click();

    // Everyone gets a popup: the Lovers see their partner, the others are not in love.
    for (const [index, page] of pages.entries()) {
      const overlay = page.locator('#lovers-overlay');
      await expect(overlay).toBeVisible({ timeout: 10000 });
      const name = names[index];
      if (name === loverA || name === loverB) {
        const partner = name === loverA ? loverB : loverA;
        await expect(overlay).toContainText(`You fell in love with ${partner}!`);
      } else {
        await expect(overlay).toContainText('You were not chosen.');
      }
    }

    // A keyboard user starts on "Got it"; the game behind the popup is inert.
    await expect(keyboardPage.locator('#lovers-confirm-btn')).toBeFocused();
    await expect(keyboardPage.locator('.werewolves-root')).toHaveAttribute('inert', '');
    await keyboardPage.keyboard.press('Enter');
    await expect(keyboardPage.locator('#lovers-overlay')).toBeHidden();
    await expect(keyboardPage.locator('.werewolves-root')).not.toHaveAttribute('inert', '');
    // The focus goes back to where it was.
    await expect(keyboardPage.locator('#language-switcher-select')).toBeFocused();

    // "Got it" closes the popup; the night waits until everyone confirmed.
    for (const page of pages.slice(0, -1).filter((page) => page !== keyboardPage)) {
      await page.locator('#lovers-confirm-btn').click();
      await expect(page.locator('#lovers-overlay')).toBeHidden();
    }
    const last = pages[pages.length - 1];
    await last.waitForTimeout(1500);
    await expect(last.locator('#lovers-overlay')).toBeVisible();
    await expect(host.locator('h2:has-text("Night Phase")')).toHaveCount(0);

    await last.locator('#lovers-confirm-btn').click();
    await host.waitForSelector('h2:has-text("Night Phase")', { timeout: 10000 });
  } finally {
    await closeContexts(contexts);
  }
});
