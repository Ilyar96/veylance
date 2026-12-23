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
