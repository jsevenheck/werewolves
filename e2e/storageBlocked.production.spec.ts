import { expect, test } from '@playwright/test';

function blockStorage() {
  Object.defineProperty(window, 'localStorage', {
    get() {
      throw new DOMException('Browser storage is disabled', 'SecurityError');
    },
  });
}

test('a blocked localStorage getter does not prevent hosting or room updates', async ({
  page,
  browser,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.addInitScript(blockStorage);
  await page.goto('/');
  const create = page.getByRole('button', { name: 'Create Lobby' });
  await expect(create).toBeVisible({ timeout: 5000 });
  await page.locator('#create-form').getByRole('textbox', { name: 'Your name' }).fill('Host');
  await create.click();
  const room = page.locator('[data-room-code]');
  await expect(room).toBeVisible();
  const code = (await room.getAttribute('data-room-code')) ?? '';
  expect(code).toMatch(/^[A-Z0-9]{4}$/);

  const guest = await browser.newPage();
  try {
    guest.on('pageerror', (error) => pageErrors.push(error.message));
    await guest.addInitScript(blockStorage);
    await guest.goto(new URL(`/?room=${code}`, page.url()).href);
    await guest.locator('#join-form').getByRole('textbox', { name: 'Your name' }).fill('Guest');
    await guest.getByRole('button', { name: 'Join Game' }).click();
    await expect(page.getByText('Players (2)', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Leave Game' }).click();
    await expect(create).toBeVisible();
    expect(pageErrors).toEqual([]);
  } finally {
    await guest.close();
  }
});
