import { expect, test } from '@playwright/test';

test('slow lobby creation retries with the original name and preserves the session', async ({
  page,
}) => {
  const requestedNames: string[] = [];
  const held: (() => void)[] = [];
  let holding = true;
  await page.routeWebSocket('**/socket.io/**', (client) => {
    const server = client.connectToServer();
    const createIds = new Set<string>();
    client.onMessage((frame) => {
      const create =
        typeof frame === 'string' && frame.match(/^42\/g\/werewolves,(\d+)\["createRoom",(.*)\]$/);
      if (create) {
        createIds.add(create[1]);
        requestedNames.push(JSON.parse(create[2]).name);
      }
      server.send(frame);
    });
    server.onMessage((frame) => {
      if (
        holding &&
        typeof frame === 'string' &&
        (frame.startsWith('42/g/werewolves,["roomUpdate",') ||
          createIds.has(frame.match(/^43\/g\/werewolves,(\d+)\[/)?.[1] ?? ''))
      ) {
        held.push(() => client.send(frame));
      } else {
        client.send(frame);
      }
    });
  });
  await page.goto('/');
  const name = page.locator('#create-form').getByRole('textbox', { name: 'Your name' });
  const create = page.getByRole('button', { name: 'Create Lobby' });
  await name.fill('Host');
  await create.click();
  await expect(page.getByRole('status')).toContainText('You can try again', { timeout: 8000 });
  await expect(create).toBeEnabled();
  await expect(name).toBeDisabled();
  // Even an autofill or script changing the field cannot change the retry payload.
  await name.evaluate((input: HTMLInputElement) => {
    input.value = 'Changed Host';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await create.click();
  await expect.poll(() => requestedNames).toEqual(['Host', 'Host']);
  await expect.poll(() => held.length).toBe(3); // Two acknowledgements, one lobby snapshot.
  holding = false;
  held.forEach((send) => send());

  const room = page.locator('[data-room-code]');
  await expect(room).toBeVisible();
  const code = (await room.getAttribute('data-room-code')) ?? '';
  expect(code).toMatch(/^[A-Z0-9]{4}$/);
  await expect
    .poll(() =>
      page.evaluate(() => JSON.parse(localStorage.getItem('werewolves.session') ?? 'null'))
    )
    .toMatchObject({ roomCode: code, name: 'Host', resumeToken: expect.any(String) });
  await page.reload();
  await expect(room).toHaveAttribute('data-room-code', code);
});

for (const leaveBeforeAck of [false, true]) {
  test(`delayed create acknowledgement ${leaveBeforeAck ? 'does not restore a room the host left' : 'preserves the host session across reload'}`, async ({
    page,
  }) => {
    const storageKey = 'werewolves.session';
    let createRequestCount = 0;
    let releaseAck: (() => void) | undefined;
    const stateRequests: string[] = [];
    await page.routeWebSocket('**/socket.io/**', (client) => {
      const server = client.connectToServer();
      let createAckId: string | undefined;
      client.onMessage((frame) => {
        if (typeof frame === 'string') {
          const create = frame.match(/^42\/g\/werewolves,(\d+)\["createRoom",/);
          if (create) {
            createRequestCount++;
            if (createRequestCount === 1) createAckId = create[1];
          }
          if (frame.includes('["requestState",')) stateRequests.push(frame);
        }
        server.send(frame);
      });
      server.onMessage((frame) => {
        if (
          createAckId &&
          typeof frame === 'string' &&
          frame.startsWith(`43/g/werewolves,${createAckId}[`)
        ) {
          createAckId = undefined;
          releaseAck = () => client.send(frame);
          return;
        }
        client.send(frame);
      });
    });
    await page.goto('/');
    const create = page.getByRole('button', { name: 'Create Lobby' });
    await page.locator('#create-form').getByRole('textbox', { name: 'Your name' }).fill('Host');
    await create.click();
    const room = page.locator('[data-room-code]');
    await expect(room).toBeVisible(); // The real roomUpdate must not be delayed.
    const code = (await room.getAttribute('data-room-code')) ?? '';
    expect(code).toMatch(/^[A-Z0-9]{4}$/);
    await expect.poll(() => Boolean(releaseAck)).toBe(true);
    expect(await page.evaluate((key) => localStorage.getItem(key), storageKey)).toBeNull();

    if (leaveBeforeAck) {
      await page.getByRole('button', { name: 'Leave Game' }).click();
      await expect(create).toBeVisible();
    }

    // Hold only the real acknowledgement beyond the former five-second cutoff.
    await new Promise((resolve) => setTimeout(resolve, 6000));
    expect(createRequestCount).toBe(1);
    releaseAck!();

    if (leaveBeforeAck) {
      await expect(create).toBeVisible();
      await page
        .locator('#create-form')
        .getByRole('textbox', { name: 'Your name' })
        .fill('New Host');
      await create.click();
      await expect(room).toBeVisible();
      await expect(room).not.toHaveAttribute('data-room-code', code);
      // The next room's real requestState confirms the browser has processed the
      // released frame. The old callback must not have requested the old room.
      await expect.poll(() => stateRequests.length).toBeGreaterThan(0);
      expect(stateRequests.some((frame) => frame.includes(`"roomCode":"${code}"`))).toBe(false);
    } else {
      await expect
        .poll(() =>
          page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null'), storageKey)
        )
        .toMatchObject({ roomCode: code, name: 'Host', resumeToken: expect.any(String) });
      await page.reload();
      await expect(room).toHaveAttribute('data-room-code', code);
    }
  });
}
