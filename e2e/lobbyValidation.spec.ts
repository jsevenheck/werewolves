import { test, expect } from '@playwright/test';
import { closeContexts, configureRoles, createLobbyWithPlayers } from './helpers';

test('precheck blocks starting when there is no werewolf', async ({ browser }) => {
  const names = ['Host', 'Player2', 'Player3', 'Player4', 'Player5'];
  const { contexts, pages } = await createLobbyWithPlayers(browser, names);
  const [host] = pages;

  try {
    await configureRoles(host, {
      werewolf: 0,
      seer: 0,
      hunter: 0,
      witch: 0,
      armor: 0,
      joker: 0,
      guard: 0,
    });

    await host.waitForTimeout(600);
    await host.waitForSelector('#start-game', { timeout: 10000 });

    const dialogPromise = new Promise<string>((resolve) => {
      host.once('dialog', (dialog) => {
        const message = dialog.message();
        dialog.accept();
        resolve(message);
      });
    });

    await host.locator('#start-game').click({ force: true });
    const message = await dialogPromise;
    expect(message).toBe('Need at least 1 Werewolf');
  } finally {
    await closeContexts(contexts);
  }
});

test('precheck blocks starting when role count exceeds players', async ({ browser }) => {
  const names = ['Host', 'Player2', 'Player3', 'Player4', 'Player5'];
  const { contexts, pages } = await createLobbyWithPlayers(browser, names);
  const [host] = pages;

  try {
    await configureRoles(host, {
      werewolf: 6,
      seer: 1,
      hunter: 0,
      witch: 0,
      armor: 0,
      joker: 0,
      guard: 0,
    });

    await host.waitForTimeout(600);
    await host.waitForSelector('#start-game', { timeout: 10000 });

    const dialogPromise = new Promise<string>((resolve) => {
      host.once('dialog', (dialog) => {
        const message = dialog.message();
        dialog.accept();
        resolve(message);
      });
    });

    await host.locator('#start-game').click({ force: true });
    const message = await dialogPromise;
    expect(message).toBe('Role count exceeds players');
  } finally {
    await closeContexts(contexts);
  }
});

test('guests see the role setup read-only and live', async ({ browser }) => {
  const { contexts, pages } = await createLobbyWithPlayers(browser, ['Host', 'Guest']);
  const [host, guest] = pages;
  const overview = guest.locator('#role-overview');

  try {
    await expect(overview.locator('[data-role="mayor"]')).toContainText('On');

    await host.locator('.role-input[data-role="werewolf"]').fill('3');
    await host.locator('.role-input[data-role="jesus"]').fill('1');
    await host.locator('.role-input[data-role="witch"]').fill('0');
    await host.locator('.toggle-control[role="switch"]').click();

    await expect(overview.locator('[data-role="werewolf"] strong')).toHaveText('3');
    await expect(overview.locator('[data-role="jesus"] strong')).toHaveText('1');
    // Unused roles stay listed, in the host's order, so that everyone sees what exists.
    await expect(overview.locator('[data-role="witch"] strong')).toHaveText('0');
    const roleOrder = (selector: string, page: typeof host) =>
      page.locator(selector).evaluateAll((els) => els.map((el) => el.getAttribute('data-role')));
    expect(await roleOrder('#role-overview ul:first-of-type li', guest)).toEqual(
      await roleOrder('.role-input', host)
    );
    await expect(overview.locator('[data-role="mayor"] strong')).toHaveText('Off');

    await expect(guest.locator('#role-config')).toHaveCount(0);
    await expect(overview.locator('input, button, [role="switch"]')).toHaveCount(0);
    await expect(host.locator('#role-overview')).toHaveCount(0);
  } finally {
    await closeContexts(contexts);
  }
});

test('a guest who becomes host gets the inputs with the same setup', async ({ browser }) => {
  const { contexts, pages } = await createLobbyWithPlayers(browser, ['Host', 'Guest', 'Other']);
  const [host, guest, other] = pages;

  try {
    await host.locator('.role-input[data-role="jesus"]').fill('1');
    await expect(guest.locator('#role-overview [data-role="jesus"] strong')).toHaveText('1');

    await host.click('#leave-room');

    await expect(guest.locator('#role-overview')).toHaveCount(0);
    const jesusInput = guest.locator('.role-input[data-role="jesus"]');
    await expect(jesusInput).toHaveValue('1');

    // A change by the new host reaches the others and keeps the rest of the setup.
    await guest.locator('.role-input[data-role="guard"]').fill('1');
    await expect(other.locator('#role-overview [data-role="guard"] strong')).toHaveText('1');
    await expect(other.locator('#role-overview [data-role="jesus"] strong')).toHaveText('1');
  } finally {
    await closeContexts(contexts);
  }
});
