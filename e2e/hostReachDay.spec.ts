import { test, expect, type Page } from '@playwright/test';
import {
  advanceToDay,
  closeContexts,
  configureRoles,
  createLobbyWithPlayers,
  startGameAndReady,
  waitForDayOnAllPages,
} from './helpers';

test('host can start a 5-player game and reach day', async ({ browser }) => {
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
    });

    await startGameAndReady(pages);
    const advanceResult = await advanceToDay(host, pages);
    await waitForDayOnAllPages(pages);

    const dayPage = advanceResult.dayPage || host;
    await dayPage.waitForSelector('h3:has-text("Night Report")', { timeout: 15000 });
    const voteForm = dayPage.locator('#vote-form');
    if (await voteForm.count()) {
      await expect(voteForm).toBeVisible();
    } else {
      await expect(dayPage.locator('text=You are dead')).toBeVisible();
    }
  } finally {
    await closeContexts(contexts);
  }
});

test('"End voting" is offered only while more than half have not voted', async ({ browser }) => {
  const names = ['Host', 'Player 2', 'Player 3', 'Player 4', 'Player 5', 'Player 6'];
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
    await advanceToDay(host, pages, { avoidWolfTargetName: 'Host' });
    await waitForDayOnAllPages(pages);

    // Five players are alive; the host waits while the others vote one by one.
    const voters: Page[] = [];
    for (const page of pages.slice(1)) {
      if (await page.locator('#vote-form').isVisible()) voters.push(page);
    }
    expect(voters).toHaveLength(4);
    const endVote = host.locator('#end-vote-btn');
    const abstain = async (page: Page) => {
      await page.locator('#vote-form select[name="target"]').selectOption('__abstain__');
      await page.locator('#vote-submit').click();
    };

    await expect(endVote).toBeVisible({ timeout: 10000 });
    await abstain(voters[0]);
    await abstain(voters[1]);
    await expect(host.locator('text=2 / 5')).toBeVisible();
    // 3 of 5 missing: more than half.
    await expect(endVote).toBeVisible();
    await abstain(voters[2]);
    await expect(host.locator('text=3 / 5')).toBeVisible();
    // 2 of 5 missing: no longer offered.
    await expect(endVote).toBeHidden();
  } finally {
    await closeContexts(contexts);
  }
});
