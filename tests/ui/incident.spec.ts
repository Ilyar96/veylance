import { execFileSync } from 'node:child_process';
import { expect, test } from '@playwright/test';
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

test.afterEach(() => {
  setTargetMode('normal');
});

test('сбой цели открывает инцидент, подтверждение и восстановление закрывают его', async ({
  page,
}) => {
  test.setTimeout(420_000);
  setTargetMode('normal');
  await register(page);
  await createProject(page);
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
