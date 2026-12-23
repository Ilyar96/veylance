import { execFileSync } from 'node:child_process';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { createMonitor, createProject, noOverflow, register } from './helpers';

// Порт mock-target не опубликован на хосте, поэтому по умолчанию команда
// выполняется внутри контейнера полного Compose-стека.
function setTargetMode(mode: 'fail' | 'normal') {
  const base = process.env.MOCK_TARGET_CONTROL_URL;
  if (base) {
    execFileSync(process.execPath, [
      '-e',
      `fetch(${JSON.stringify(`${base}/control?mode=${mode}`)},{method:'POST'}).then((r)=>process.exit(r.ok?0:1))`,
    ]);
    return;
  }
  execFileSync(
    'docker',
    [
      'compose',
      '--project-directory',
      '.',
      '-f',
      'infra/compose/docker-compose.yml',
      '--profile',
      'apps',
      'exec',
      '-T',
      'mock-target',
      'node',
      '-e',
      `fetch('http://127.0.0.1:3002/control?mode=${mode}',{method:'POST'}).then((r)=>process.exit(r.ok?0:1))`,
    ],
    { stdio: 'inherit' },
  );
}

async function waitForMail(
  request: APIRequestContext,
  email: string,
  subject: string,
) {
  const mailpit = process.env.MAILPIT_BASE_URL ?? 'http://127.0.0.1:8025';
  await expect
    .poll(
      async () => {
        const response = await request.get(`${mailpit}/api/v1/search`, {
          params: { query: `to:${email}` },
        });
        if (!response.ok())
          throw new Error(`Mailpit HTTP ${response.status()}`);
        const body: unknown = await response.json();
        if (
          !body ||
          typeof body !== 'object' ||
          !('messages' in body) ||
          !Array.isArray(body.messages)
        )
          throw new Error('Invalid Mailpit response');
        return body.messages.some(
          (message: unknown) =>
            typeof message === 'object' &&
            message !== null &&
            'Subject' in message &&
            message.Subject === subject,
        );
      },
      { timeout: 180_000, intervals: [1000, 3000, 5000] },
    )
    .toBe(true);
}

test.afterEach(() => {
  setTargetMode('normal');
});

test('уведомления и жизненный цикл инцидента', async ({ page, request }) => {
  test.setTimeout(480_000);
  setTargetMode('normal');
  const email = await register(page);
  await createProject(page);
  await page.getByRole('link', { name: 'Настройки' }).first().click();
  await page.getByRole('button', { name: 'Добавить email' }).click();
  await page.getByRole('textbox', { name: 'Email', exact: true }).fill(email);
  await page.getByRole('button', { name: 'Добавить', exact: true }).click();
  await expect(page.getByText(email).locator('visible=true')).toBeVisible();
  await page.getByRole('button', { name: 'Тестовая отправка' }).click();
  await expect(
    page.getByText('Тестовое сообщение поставлено в очередь.'),
  ).toBeVisible();
  await waitForMail(request, email, 'Veylance: тестовое уведомление');
  await noOverflow(page);
  await page.getByRole('link', { name: 'Мониторы' }).first().click();
  await createMonitor(page);
  await page.getByRole('link', { name: 'Тестовый монитор' }).first().click();
  await expect(page.getByText('Доступен').first()).toBeVisible({
    timeout: 90_000,
  });
  await expect(page.getByText('Инцидентов не было')).toBeVisible();
  await noOverflow(page);

  setTargetMode('fail');
  await expect(page.getByText('Открытый инцидент')).toBeVisible({
    timeout: 180_000,
  });
  await waitForMail(request, email, 'Veylance: инцидент открыт');
  await noOverflow(page);

  await page
    .getByRole('link', { name: 'Инциденты', exact: true })
    .first()
    .click();
  await page.waitForURL(/\/incidents(\?|$)/);
  await expect(
    page.getByRole('heading', { name: 'Инциденты', exact: true, level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByText('Открыт', { exact: true }).locator('visible=true').first(),
  ).toBeVisible();
  await noOverflow(page);
  await page.getByRole('link', { name: 'Тестовый монитор' }).first().click();
  await expect(
    page.getByRole('heading', { name: 'Тестовый монитор' }),
  ).toBeVisible();
  await expect(page.getByText('Хронология')).toBeVisible();
  await expect(page.getByText('Инцидент открыт')).toBeVisible();
  await noOverflow(page);

  await page.getByRole('button', { name: 'Подтвердить инцидент' }).click();
  await expect(page.getByText('Инцидент подтверждён')).toBeVisible();
  await noOverflow(page);

  setTargetMode('normal');
  await expect(page.getByText('Инцидент закрыт')).toBeVisible({
    timeout: 120_000,
  });
  await expect(page.getByText('Закрыт', { exact: true })).toBeVisible();
  await noOverflow(page);

  await page.getByRole('link', { name: 'К списку инцидентов' }).click();
  await page.getByLabel('Состояние').selectOption('closed');
  await expect(
    page.getByText('Закрыт', { exact: true }).locator('visible=true').first(),
  ).toBeVisible();
  await noOverflow(page);
  await page.getByLabel('Состояние').selectOption('open');
  await expect(
    page.getByText('Нет инцидентов с таким состоянием'),
  ).toBeVisible();
  await noOverflow(page);
});
