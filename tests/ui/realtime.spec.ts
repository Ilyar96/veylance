import { expect, test } from '@playwright/test';
import {
  createMonitor,
  createProject,
  noOverflow,
  register,
  setTargetMode,
} from './helpers';

test.afterEach(() => setTargetMode('normal'));

test('обновление статуса приходит в обе вкладки без перезагрузки', async ({
  page,
  context,
}) => {
  test.setTimeout(240_000);
  setTargetMode('normal');
  let confirmedAt = 0;
  page.on('websocket', (socket) => {
    socket.on('framereceived', ({ payload }) => {
      if (
        typeof payload === 'string' &&
        payload.includes('"check.completed"') &&
        payload.includes('"status":"down"')
      )
        confirmedAt = Date.now();
    });
  });
  await register(page);
  await createProject(page);
  await createMonitor(page);
  await expect(page.getByText('На связи')).toBeVisible();
  await expect(
    page.getByText('Доступен', { exact: true }).locator('visible=true').first(),
  ).toBeVisible({
    timeout: 90_000,
  });
  const second = await context.newPage();
  await second.goto(page.url());
  await expect(second.getByText('На связи')).toBeVisible();
  await expect(
    second
      .getByText('Доступен', { exact: true })
      .locator('visible=true')
      .first(),
  ).toBeVisible();
  let reloads = 0;
  page.on('load', () => reloads++);
  second.on('load', () => reloads++);
  setTargetMode('fail');
  await expect(
    page
      .getByText('Недоступен', { exact: true })
      .locator('visible=true')
      .first(),
  ).toBeVisible({
    timeout: 180_000,
  });
  expect(confirmedAt).toBeGreaterThan(0);
  expect(Date.now() - confirmedAt).toBeLessThanOrEqual(30_000);
  await expect(
    second
      .getByText('Недоступен', { exact: true })
      .locator('visible=true')
      .first(),
  ).toBeVisible({
    timeout: 10_000,
  });
  expect(reloads).toBe(0);
  await noOverflow(page);
  await second.close();
});

test('при блокировке сокета статус обновляется опросом', async ({ page }) => {
  test.setTimeout(240_000);
  setTargetMode('normal');
  await page.routeWebSocket(/\/socket\.io(?:\/|\?)/, (socket) =>
    socket.close(),
  );
  await register(page);
  await createProject(page);
  await createMonitor(page);
  await expect(page.getByText('Обновление по опросу')).toBeVisible({
    timeout: 30_000,
  });
  await expect(
    page.getByText('Доступен', { exact: true }).locator('visible=true').first(),
  ).toBeVisible({
    timeout: 90_000,
  });
  setTargetMode('fail');
  await expect(
    page
      .getByText('Недоступен', { exact: true })
      .locator('visible=true')
      .first(),
  ).toBeVisible({
    timeout: 180_000,
  });
  await noOverflow(page);
});
