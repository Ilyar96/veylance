import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { expect, type Page } from '@playwright/test';

export const password = 'Test-password-123!';

export function setTargetMode(mode: 'fail' | 'normal') {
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

export async function noOverflow(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => ({
        overflow:
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      })),
    )
    .toEqual({ overflow: 0 });
}

export async function register(page: Page) {
  const email = `ui-${randomUUID()}@example.com`;
  await page.goto('/register');
  await noOverflow(page);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Пароль').fill(password);
  await page.getByRole('button', { name: 'Зарегистрироваться' }).click();
  await expect(page.getByRole('heading', { name: 'Мониторы' })).toBeVisible();
  await noOverflow(page);
  return email;
}

export async function createProject(page: Page) {
  await page.getByLabel('Название нового проекта').fill('Тестовый проект');
  await page.getByRole('button', { name: 'Создать проект' }).click();
  await page.waitForURL(/[?&]project=/);
  await expect(
    page.getByRole('button', { name: 'Добавить монитор' }),
  ).toBeVisible();
  await noOverflow(page);
}

export async function createMonitor(page: Page) {
  await page.getByRole('button', { name: 'Добавить монитор' }).click();
  await noOverflow(page);
  await page.getByLabel('Название', { exact: true }).fill('Тестовый монитор');
  await page
    .getByLabel('Адрес', { exact: true })
    .fill('http://mock-target:3002/ok');
  await page.getByRole('combobox', { name: 'Интервал' }).selectOption('30');
  await page.getByRole('button', { name: 'Сохранить' }).click();
  await expect(
    page.getByRole('link', { name: 'Тестовый монитор' }).first(),
  ).toBeVisible();
  await noOverflow(page);
}
