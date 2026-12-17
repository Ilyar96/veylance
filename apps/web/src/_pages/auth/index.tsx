'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  LoginRequestSchema,
  RegisterRequestSchema,
  type LoginRequest,
} from '@veylance/contracts';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { apiClient, ApiError } from '@/shared/api/client';
import { Button } from '@/shared/ui';
import { Field, FieldError, FieldGroup, FieldLabel } from '@/shared/ui/field';
import { Input } from '@/shared/ui/input';

export function AuthPage({
  mode,
  sessionExpired = false,
}: {
  mode: 'login' | 'register';
  sessionExpired?: boolean;
}) {
  const router = useRouter();
  const isRegister = mode === 'register';
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<LoginRequest>({
    resolver: zodResolver(
      isRegister ? RegisterRequestSchema : LoginRequestSchema,
    ),
    defaultValues: { email: '', password: '' },
  });

  const submit = handleSubmit(async (values) => {
    let registered = false;
    try {
      if (isRegister) {
        await apiClient.register(values);
        registered = true;
      }
      await apiClient.login(values);
      router.replace('/');
      router.refresh();
    } catch (error) {
      if (registered) {
        setError('root', {
          message:
            'Аккаунт создан, но войти не удалось. Перейдите на страницу входа и повторите попытку.',
        });
        return;
      }
      if (error instanceof ApiError) {
        if (error.status === 429) {
          const seconds = Number(error.retryAfter);
          setError('root', {
            message:
              Number.isFinite(seconds) && seconds > 0
                ? `Слишком много попыток. Повторите через ${Math.ceil(seconds)} сек.`
                : 'Слишком много попыток. Повторите позже.',
          });
          return;
        }
        let mapped = false;
        for (const detail of error.response?.details ?? []) {
          if (detail.path === 'email' || detail.path === 'password') {
            setError(detail.path, { type: 'server', message: detail.message });
            mapped = true;
          }
        }
        if (!mapped)
          setError('root', {
            message:
              error.status === 401
                ? 'Неверный email или пароль.'
                : error.status === 409
                  ? 'Пользователь с таким email уже существует.'
                  : (error.response?.message ?? 'Не удалось выполнить запрос.'),
          });
        return;
      }
      setError('root', {
        message:
          error instanceof Error
            ? error.message
            : 'Не удалось выполнить запрос.',
      });
    }
  });

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center gap-8 px-6 py-10">
      <div>
        <p className="text-sm font-semibold">Veylance</p>
        <h1 className="mt-3 text-3xl font-bold">
          {isRegister ? 'Регистрация' : 'Вход'}
        </h1>
        {sessionExpired && (
          <p role="status" className="mt-3 text-sm text-subtle">
            Не удалось восстановить сессию. Войдите снова.
          </p>
        )}
      </div>
      <form noValidate onSubmit={(event) => void submit(event)}>
        <FieldGroup>
          <Field data-invalid={!!errors.email}>
            <FieldLabel htmlFor="email">Email</FieldLabel>
            <Input
              id="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              className="min-h-11"
              aria-invalid={!!errors.email}
              aria-describedby={errors.email ? 'email-error' : undefined}
              {...register('email')}
            />
            <FieldError id="email-error">
              {errors.email &&
                (errors.email.type === 'server'
                  ? errors.email.message
                  : 'Введите корректный email.')}
            </FieldError>
          </Field>
          <Field data-invalid={!!errors.password}>
            <FieldLabel htmlFor="password">Пароль</FieldLabel>
            <Input
              id="password"
              type="password"
              inputMode="text"
              autoComplete={isRegister ? 'new-password' : 'current-password'}
              className="min-h-11"
              aria-invalid={!!errors.password}
              aria-describedby={errors.password ? 'password-error' : undefined}
              {...register('password')}
            />
            <FieldError id="password-error">
              {errors.password &&
                (errors.password.type === 'server'
                  ? errors.password.message
                  : 'Пароль должен содержать от 12 до 128 символов.')}
            </FieldError>
          </Field>
          <FieldError>{errors.root?.message}</FieldError>
          <Button type="submit" className="min-h-11" disabled={isSubmitting}>
            {isSubmitting
              ? 'Подождите…'
              : isRegister
                ? 'Зарегистрироваться'
                : 'Войти'}
          </Button>
        </FieldGroup>
      </form>
      <p className="text-sm text-subtle">
        {isRegister ? 'Уже есть аккаунт? ' : 'Нет аккаунта? '}
        <Link
          className="font-medium text-foreground underline"
          href={isRegister ? '/login' : '/register'}
        >
          {isRegister ? 'Войти' : 'Зарегистрироваться'}
        </Link>
      </p>
    </main>
  );
}
