import { test, expect, type WebSocketRoute } from '@playwright/test';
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

test('guest leaves the old room view when it was closed while they were offline', async ({
  browser,
}) => {
  const hostContext = await browser.newContext();
  const guestContext = await browser.newContext();
  const host = await hostContext.newPage();
  const guest = await guestContext.newPage();
  let offline = false;
  let connection: { page: WebSocketRoute; server: WebSocketRoute } | null = null;

  try {
    // setOffline() keeps open WebSockets alive, so cut the connection by hand.
    await guest.routeWebSocket(/\/socket\.io\//, (ws) => {
      if (offline) {
        void ws.close();
        return;
      }
      connection = { page: ws, server: ws.connectToServer() };
    });
    await guest.route(/\/socket\.io\//, (route) => (offline ? route.abort() : route.continue()));

    await host.goto('/');
    await host.fill('#create-form input[name="name"]', 'Host');
    await host.click('#create-form button[type="submit"]');
    const code = await host.locator('[data-room-code]').getAttribute('data-room-code');
    await guest.goto(`/?room=${code}`);
    await guest.fill('#join-form input[name="name"]', 'Guest');
    await guest.click('#join-form button[type="submit"]');
    await expect(guest.locator('[data-room-code]')).toBeVisible();

    offline = true;
    await connection!.server.close();
    await connection!.page.close();
    await host.getByRole('button', { name: 'Close Session' }).click();
    await host.getByRole('button', { name: 'Yes, close' }).click();
    await expect(host.locator('#create-form')).toBeVisible();
    await expect(guest.locator('[data-room-code]')).toBeVisible();

    offline = false;
    await expect(guest.locator('#create-form')).toBeVisible({ timeout: 15000 });
    await expect(guest.locator('[data-room-code]')).toHaveCount(0);
  } finally {
    await closeContexts([hostContext, guestContext]);
  }
});

test('a kicked guest is told, returns to the start page and can join again', async ({
  browser,
}) => {
  const { contexts, pages, code } = await createLobbyWithPlayers(browser, ['Host', 'Guest']);
  const [host, guest] = pages;

  try {
    const message = new Promise<string>((resolve) => {
      guest.once('dialog', (dialog) => {
        resolve(dialog.message());
        void dialog.accept();
      });
    });
    host.on('dialog', (dialog) => dialog.accept());
    await host.getByRole('button', { name: /^Kick/ }).click();

    expect(await message).toBe('You were removed from the room.');
    await expect(guest.locator('#join-form')).toBeVisible();

    // Same tab, no reload: the connection must work again.
    await guest.fill('#join-form input[name="name"]', 'Guest Again');
    await guest.fill('#join-form input[name="code"]', code);
    await guest.click('#join-form button[type="submit"]');
    await expect(guest.locator('[data-room-code]')).toBeVisible();
  } finally {
    await closeContexts(contexts);
  }
});

test('leaving a running game asks first', async ({ browser }) => {
  const names = ['Host', 'Player 2', 'Player 3', 'Player 4', 'Player 5'];
  const { contexts, pages } = await createLobbyWithPlayers(browser, names);
  const [host, leaver] = pages;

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

    leaver.removeAllListeners('dialog');
    leaver.once('dialog', (dialog) => dialog.dismiss());
    await leaver.click('#leave-room');
    await expect(leaver.locator('#leave-room')).toBeVisible();

    leaver.once('dialog', (dialog) => dialog.accept());
    await leaver.click('#leave-room');
    await expect(leaver.locator('#create-form')).toBeVisible();
  } finally {
    await closeContexts(contexts);
  }
});
