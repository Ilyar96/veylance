import { expect, test } from '@playwright/test';
import { noOverflow } from './helpers';

const email = process.env.UI_STATS_SEED_EMAIL;
const password = process.env.UI_STATS_SEED_PASSWORD;

test('статистика демо-монитора соответствует API на разных экранах', async ({
  page,
  request,
}, testInfo) => {
  test.skip(
    !email || !password,
    'Требуется пользователь с демонстрационным сидом',
  );
  if (!email || !password) throw new Error('Missing demo seed credentials');
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Пароль').fill(password);
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await page
    .getByRole('link', { name: 'Demo monitor 1', exact: true })
    .first()
    .click();
  await expect(page.getByRole('heading', { name: 'Статистика' })).toBeVisible();
  const monitorId = new URL(page.url()).pathname.split('/').at(-1);
  if (!monitorId) throw new Error('Missing monitor id');
  const login = await request.post('/api/auth/login', {
    data: { email, password },
    headers: { origin: new URL(page.url()).origin, 'X-Veylance-Request': '1' },
  });
  if (!login.ok()) throw new Error(`Demo login failed: ${login.status()}`);
  const loginBody: unknown = await login.json();
  if (
    !loginBody ||
    typeof loginBody !== 'object' ||
    !('accessToken' in loginBody) ||
    typeof loginBody.accessToken !== 'string'
  )
    throw new Error('Missing access token');
  const section = page.getByRole('region', { name: 'Статистика' });
  for (const range of ['7d', '30d', '24h']) {
    await page.getByLabel('Диапазон').selectOption(range);
    await expect(page).toHaveURL(new RegExp(`range=${range}`));
    const response = await request.get(
      `/api/monitors/${monitorId}/stats?range=${range}`,
      {
        headers: { authorization: `Bearer ${loginBody.accessToken}` },
      },
    );
    if (!response.ok())
      throw new Error(`Statistics request failed: ${response.status()}`);
    const body: unknown = await response.json();
    if (
      !body ||
      typeof body !== 'object' ||
      !('summary' in body) ||
      !body.summary ||
      typeof body.summary !== 'object' ||
      !('checks' in body.summary) ||
      typeof body.summary.checks !== 'number' ||
      !('uptimePercent' in body.summary) ||
      typeof body.summary.uptimePercent !== 'number' ||
      !('avgLatencyMs' in body.summary) ||
      typeof body.summary.avgLatencyMs !== 'number' ||
      !('p95LatencyMs' in body.summary) ||
      typeof body.summary.p95LatencyMs !== 'number'
    ) {
      throw new Error('Unexpected statistics response');
    }
    const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
    for (const [label, value] of [
      ['Доступность', `${number.format(body.summary.uptimePercent)}%`],
      ['Средняя задержка', `${number.format(body.summary.avgLatencyMs)} мс`],
      ['P95 задержки', `${number.format(body.summary.p95LatencyMs)} мс`],
      ['Проверок', body.summary.checks.toLocaleString('ru-RU')],
    ] as const) {
      await expect(
        section.locator('[data-slot=card]').filter({ hasText: label }).first(),
      ).toContainText(value);
    }
    await expect(page).toHaveURL(new RegExp(`range=${range}`));
  }
  for (const { width, height } of [
    { width: 360, height: 800 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize({ width, height });
    await noOverflow(page);
    const bar = page.getByTestId(width < 768 ? 'uptime-30' : 'uptime-90');
    await expect(bar).toBeVisible();
    await expect(bar.locator(':scope > div')).toHaveCount(
      width < 768 ? 30 : 90,
    );
  }
  if (testInfo.project.name === 'mobile') {
    await page.setViewportSize({ width: 360, height: 800 });
    const chart = page.locator('[data-slot=chart] .recharts-wrapper');
    await chart.scrollIntoViewIfNeeded();
    const box = await chart.boundingBox();
    if (!box) throw new Error('Chart is not visible');
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await expect
      .poll(() =>
        page
          .locator('.recharts-tooltip-wrapper')
          .evaluate((element) => getComputedStyle(element).opacity),
      )
      .toBe('1');
  }
});
