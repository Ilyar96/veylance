import { describe, expect, it } from 'vitest';
import {
  LoginRequestSchema,
  RegisterRequestSchema,
  UserSchema,
} from './auth.js';

describe.each([RegisterRequestSchema, LoginRequestSchema])(
  'учётные данные',
  (schema) => {
    it('нормализует email и отбрасывает лишние поля', () => {
      expect(
        schema.parse({
          email: '  User@Example.COM  ',
          password: 'a'.repeat(12),
          extra: true,
        }),
      ).toEqual({ email: 'user@example.com', password: 'a'.repeat(12) });
    });

    it.each(['invalid', '', 'user@example'])('отклоняет email %s', (email) => {
      expect(
        schema.safeParse({ email, password: 'a'.repeat(12) }).success,
      ).toBe(false);
    });

    it.each([11, 129])('отклоняет пароль длиной %i', (length) => {
      expect(
        schema.safeParse({
          email: 'user@example.com',
          password: 'a'.repeat(length),
        }).success,
      ).toBe(false);
    });

    it.each([12, 128])('принимает пароль длиной %i', (length) => {
      expect(
        schema.safeParse({
          email: 'user@example.com',
          password: 'a'.repeat(length),
        }).success,
      ).toBe(true);
    });
  },
);

it('не включает хэш пароля в представление пользователя', () => {
  const result = UserSchema.parse({
    id: '4f1c9e4a-3b2d-4c1e-9a7f-2d8e6b5c4a10',
    email: 'USER@example.com',
    createdAt: '2026-12-05T00:00:00Z',
    updatedAt: '2026-12-05T00:00:00Z',
    passwordHash: 'secret',
  });
  expect(result).not.toHaveProperty('passwordHash');
  expect(result.email).toBe('user@example.com');
});
