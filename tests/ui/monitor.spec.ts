import { expect, test } from '@playwright/test';
import {
  createMonitor,
  createProject,
  noOverflow,
  password,
  register,
} from './helpers';
test('регистрация, проект и доступность монитора', async ({ page }) => {
  await register(page);
  await createProject(page);
  await createMonitor(page);
  await page.getByRole('link', { name: 'Тестовый монитор' }).first().click();
  await expect(
    page.getByRole('heading', { name: 'Тестовый монитор' }),
  ).toBeVisible();
  await noOverflow(page);
  await expect(page.getByText('Доступен').first()).toBeVisible({
    timeout: 90_000,
  });
});

test('сертификат виден в списке и не нарушает раскладку', async ({ page }) => {
  await register(page);
  await createProject(page);
  let monitorId = '';
  await page.route('**/api/projects/*/ssl-certificates', async (route) => {
    await route.fulfill({
      json: monitorId
        ? [
            {
              monitorId,
              origin: 'https://example.com',
              checkedAt: '2026-01-01T00:00:00.000Z',
              validTo: '2099-01-15T00:00:00.000Z',
              daysRemaining: 14,
              expired: false,
              issuer: { CN: 'Test issuer' },
              trustError: null,
              lastError: null,
            },
          ]
        : [],
    });
  });
  await page.getByRole('button', { name: 'Добавить монитор' }).click();
  await page.getByLabel('Название', { exact: true }).fill('SSL монитор');
  await page.getByLabel('Адрес', { exact: true }).fill('https://example.com');
  const created = page.waitForResponse(
    (response) =>
      response.url().includes('/monitors') &&
      response.request().method() === 'POST' &&
      response.ok(),
  );
  await page.getByRole('button', { name: 'Сохранить' }).click();
  const body: unknown = await (await created).json();
  if (
    !body ||
    typeof body !== 'object' ||
    !('id' in body) ||
    typeof body.id !== 'string'
  )
    throw new Error('Missing monitor ID');
  monitorId = body.id;
  await page.reload();
  for (const viewport of [
    { width: 360, height: 800 },
    { width: 390, height: 844 },
    { width: 768, height: 1024 },
    { width: 1280, height: 800 },
  ]) {
    await page.setViewportSize(viewport);
    await expect(
      page
        .locator('span:visible')
        .filter({ hasText: 'Скоро истекает: 14 дн.' }),
    ).toBeVisible();
    await noOverflow(page);
  }
  await page
    .locator('a:visible')
    .filter({ hasText: 'SSL монитор' })
    .first()
    .click();
  await expect(
    page.getByRole('heading', { name: 'SSL-сертификат' }),
  ).toBeVisible();
  await expect(page.getByText(/Test issuer/)).toBeVisible();
  await noOverflow(page);
});

test('вход и выход', async ({ page }) => {
  const email = await register(page);
  await page.getByRole('button', { name: 'Выйти' }).click();
  await expect(page.getByRole('heading', { name: 'Вход' })).toBeVisible();
  await noOverflow(page);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Пароль').fill(password);
  await page.getByRole('button', { name: 'Войти', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Мониторы' })).toBeVisible();
  await noOverflow(page);
});

test('валидация, редактирование, пауза и удаление', async ({ page }) => {
  await register(page);
  await createProject(page);
  await page.getByRole('button', { name: 'Добавить монитор' }).click();
  await page.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByLabel('Название', { exact: true })).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  await expect(page.getByLabel('Адрес', { exact: true })).toHaveAttribute(
    'aria-invalid',
    'true',
  );
  await noOverflow(page);
  await page.getByRole('button', { name: 'Отмена' }).click();
  await createMonitor(page);
  await page.getByRole('link', { name: 'Тестовый монитор' }).first().click();
  await expect(
    page.getByRole('heading', { name: 'Тестовый монитор' }),
  ).toBeVisible();
  await noOverflow(page);
  await page.getByRole('button', { name: 'Редактировать монитор' }).click();
  await page.getByLabel('Название', { exact: true }).fill('Изменённый монитор');
  await page.getByRole('button', { name: 'Сохранить' }).click();
  await expect(
    page.getByRole('heading', { name: 'Изменённый монитор' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Приостановить' }).click();
  await expect(page.getByText('На паузе')).toBeVisible();
  await page.getByRole('button', { name: 'Возобновить' }).click();
  await expect(
    page.getByRole('button', { name: 'Приостановить' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Удалить', exact: true }).click();
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: 'Удалить', exact: true })
    .click();
  await expect(page.getByText('Мониторов пока нет')).toBeVisible();
  await noOverflow(page);
});
