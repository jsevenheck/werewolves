import { test, expect } from '@playwright/test';
import {
  advanceToDay,
  closeContexts,
  configureRoles,
  createLobbyWithPlayers,
  ensureHunterOverlay,
  proceedToNightIfAvailable,
  reconnectPage,
  startGameAndReady,
  voteAllForTarget,
  waitForDayOnAllPages,
} from './helpers';

test('hunter prompt allows a follow-up shot', async ({ browser }) => {
  const names = ['Host', 'Player 2', 'Player 3', 'Player 4', 'Player 5', 'Player 6'];
  const { contexts, pages, code } = await createLobbyWithPlayers(browser, names);
  const [host] = pages;
  const players = pages.map((page, index) => ({ page, name: names[index] }));

  try {
    await configureRoles(host, {
      werewolf: 1,
      seer: 0,
      hunter: 1,
      witch: 0,
      armor: 0,
      joker: 0,
      guard: 0,
    });

    await startGameAndReady(pages);
    const hunterPlayer = players[1];
    const safeTarget = players[2]?.name || players[3]?.name || players[4]?.name;
    const advanceResult = await advanceToDay(host, pages, {
      allowHunterStop: true,
      wolfTargetName: safeTarget,
    });
    expect(advanceResult).toMatchObject({ dayVisible: true, hunterShot: false, gameOver: false });

    if (!advanceResult.hunterShot && !advanceResult.gameOver) {
      const dayPage = advanceResult.dayPage || host;
      await waitForDayOnAllPages(pages);
      await reconnectPage(hunterPlayer.page, code);
      await voteAllForTarget(players, hunterPlayer.name);
      await dayPage.waitForSelector(`text=${hunterPlayer.name} was voted out`, { timeout: 20000 });
      const overlayReady = await ensureHunterOverlay(hunterPlayer.page, code);
      expect(overlayReady).toBe(true);
      const { page: hunter } = hunterPlayer;
      const dialog = hunter.getByRole('dialog', { name: "Hunter's Last Shot" });
      const target = dialog.getByRole('combobox');
      const fire = dialog.getByRole('button');
      await expect(target).toBeFocused();
      await expect(fire).toBeDisabled();
      await hunter.keyboard.press('Tab');
      await expect(target).toBeFocused();

      await target.selectOption({ label: names[3] });
      await hunter.keyboard.press('Shift+Tab');
      await expect(fire).toBeFocused();
      await hunter.keyboard.press('Tab');
      await expect(target).toBeFocused();
      await hunter.keyboard.press('Tab');
      await expect(fire).toBeFocused();

      // Leaving through the actual UI invalidates the focused submit action.
      pages[3].removeAllListeners('dialog');
      pages[3].once('dialog', (confirmation) => confirmation.accept());
      await pages[3].locator('#leave-room').click();
      await expect(pages[3].locator('#create-form')).toBeVisible();
      await expect(target).toHaveValue('');
      await expect(fire).toBeDisabled();
      await expect(target).toBeFocused();
      await target.selectOption({ label: names[4] });
      await hunter.keyboard.press('Tab');
      await expect(fire).toBeFocused();
      await hunter.keyboard.press('Enter');
      await expect(dialog).toBeHidden();
      await expect(hunter.locator('.werewolves-root')).toBeFocused();
      // After hunter shot, proceed to night if game didn't end
      await proceedToNightIfAvailable(host);
    }

    const resultPage = advanceResult.dayPage || host;
    await resultPage.waitForSelector('text=shot by Hunter', { timeout: 20000 });
  } finally {
    await closeContexts(contexts);
  }
});
