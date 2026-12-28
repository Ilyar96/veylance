'use client';

import { Drawer as DrawerPrimitive } from '@base-ui/react/drawer';
import { useQueryClient } from '@tanstack/react-query';
import { MonitorSchema, type Monitor } from '@veylance/contracts';
import { useEffect, useState } from 'react';
import { useForm, type FieldPath } from 'react-hook-form';
import { apiClient, ApiError } from '@/shared/api/client';
import { Button } from '@/shared/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/shared/ui/dialog';
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
} from '@/shared/ui/drawer';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@/shared/ui/field';
import { Input } from '@/shared/ui/input';
import { NativeSelect, NativeSelectOption } from '@/shared/ui/native-select';
import {
  monitorErrorField,
  parseMonitorForm,
  type MonitorFormValues as Values,
} from './monitor-form-model';

export function MonitorForm({
  projectId,
  monitor,
  onSaved,
  onCancel,
  onPendingChange,
}: {
  projectId: string;
  monitor?: Monitor;
  onSaved: () => void;
  onCancel: () => void;
  onPendingChange?: (pending: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<Values>({
    defaultValues: {
      name: monitor?.name ?? '',
      url: monitor?.url ?? '',
      method: monitor?.method ?? 'GET',
      intervalSeconds: monitor?.intervalSeconds ?? 60,
      timeoutSeconds: monitor?.timeoutSeconds ?? 10,
      expectedStatusCodes: monitor?.expectedStatusCodes.join(', ') ?? '200',
      headers: JSON.stringify(monitor?.headers ?? {}, null, 2),
      body: monitor?.body ?? '',
      keyword: monitor?.keyword ?? '',
    },
  });

  function showFieldError(
    field: FieldPath<Values>,
    message: string,
    type?: string,
  ) {
    if (field === 'headers' || field === 'body' || field === 'keyword') {
      setAdvancedOpen(true);
    }
    setError(field, { type, message });
  }

  const submit = handleSubmit(async (values) => {
    const parsed = parseMonitorForm(values);
    if (!parsed.success) {
      for (const issue of parsed.errors) {
        const field = monitorErrorField(issue.path);
        if (field) showFieldError(field, issue.message);
        else setError('root', { message: issue.message });
      }
      return;
    }
    onPendingChange?.(true);
    try {
      const path = monitor
        ? `/api/monitors/${encodeURIComponent(monitor.id)}`
        : `/api/projects/${encodeURIComponent(projectId)}/monitors`;
      const response = await apiClient.request(path, {
        method: monitor ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed.data),
      });
      const saved = MonitorSchema.parse(await response.json());
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['monitors', projectId] }),
        queryClient.invalidateQueries({
          queryKey: ['monitor-statuses', projectId],
        }),
        queryClient.invalidateQueries({ queryKey: ['monitor', saved.id] }),
      ]);
      onSaved();
    } catch (error) {
      if (error instanceof ApiError) {
        if (error.response?.code === 'MONITOR_LIMIT_EXCEEDED') {
          setError('root', {
            message:
              'Достигнут лимит мониторов. Удалите ненужный монитор и повторите попытку.',
          });
          return;
        }
        let mapped = false;
        let unmapped = false;
        for (const detail of error.response?.details ?? []) {
          const field = monitorErrorField(detail.path);
          if (field) {
            showFieldError(field, detail.message, 'server');
            mapped = true;
          } else {
            unmapped = true;
          }
        }
        if (!mapped || unmapped) setError('root', { message: error.message });
      } else {
        setError('root', {
          message:
            error instanceof Error
              ? error.message
              : 'Не удалось сохранить монитор.',
        });
      }
    } finally {
      onPendingChange?.(false);
    }
  });

  const info = (name: keyof Values, hint: string) => (
    <>
      <FieldDescription id={`${name}-hint`}>{hint}</FieldDescription>
      <FieldError id={`${name}-error`}>{errors[name]?.message}</FieldError>
    </>
  );
  const attrs = (name: keyof Values) => ({
    id: name,
    'aria-invalid': !!errors[name],
    'aria-describedby': `${name}-hint${errors[name] ? ` ${name}-error` : ''}`,
  });

  return (
    <form
      id="monitor-form"
      tabIndex={-1}
      noValidate
      onSubmit={(event) => void submit(event)}
      className="min-h-0 overflow-y-auto overscroll-contain p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
    >
      <FieldGroup>
        <Field data-invalid={!!errors.name}>
          <FieldLabel htmlFor="name">Название</FieldLabel>
          <Input
            {...attrs('name')}
            {...register('name')}
            autoComplete="off"
            className="min-h-11"
          />
          {info('name', 'Название для списка мониторов.')}
        </Field>
        <Field data-invalid={!!errors.url}>
          <FieldLabel htmlFor="url">Адрес</FieldLabel>
          <Input
            {...attrs('url')}
            {...register('url')}
            type="url"
            inputMode="url"
            autoComplete="url"
            className="min-h-11"
          />
          {info('url', 'Адрес HTTP или HTTPS.')}
        </Field>
        <Field data-invalid={!!errors.method}>
          <FieldLabel htmlFor="method">Метод</FieldLabel>
          <NativeSelect
            {...attrs('method')}
            {...register('method')}
            className="w-full [&_select]:min-h-11"
          >
            {['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'].map((method) => (
              <NativeSelectOption key={method} value={method}>
                {method}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          {info('method', 'HTTP-метод проверки.')}
        </Field>
        <Field data-invalid={!!errors.intervalSeconds}>
          <FieldLabel htmlFor="intervalSeconds">Интервал</FieldLabel>
          <NativeSelect
            {...attrs('intervalSeconds')}
            {...register('intervalSeconds', { valueAsNumber: true })}
            className="w-full [&_select]:min-h-11"
          >
            {[
              30,
              60,
              120,
              300,
              600,
              1800,
              3600,
              86400,
              ...(monitor ? [monitor.intervalSeconds] : []),
            ]
              .filter((v, i, a) => a.indexOf(v) === i)
              .sort((a, b) => a - b)
              .map((value) => (
                <NativeSelectOption key={value} value={value}>
                  {value < 60
                    ? `${value} сек.`
                    : value < 3600
                      ? `${value / 60} мин.`
                      : `${value / 3600} ч.`}
                </NativeSelectOption>
              ))}
          </NativeSelect>
          {info('intervalSeconds', 'Как часто выполнять проверку.')}
        </Field>
        <Field data-invalid={!!errors.timeoutSeconds}>
          <FieldLabel htmlFor="timeoutSeconds">Таймаут</FieldLabel>
          <NativeSelect
            {...attrs('timeoutSeconds')}
            {...register('timeoutSeconds', { valueAsNumber: true })}
            className="w-full [&_select]:min-h-11"
          >
            {[
              1,
              5,
              10,
              15,
              20,
              30,
              60,
              120,
              300,
              ...(monitor ? [monitor.timeoutSeconds] : []),
            ]
              .filter((v, i, a) => a.indexOf(v) === i)
              .sort((a, b) => a - b)
              .map((value) => (
                <NativeSelectOption key={value} value={value}>
                  {value} сек.
                </NativeSelectOption>
              ))}
          </NativeSelect>
          {info('timeoutSeconds', 'Время ожидания ответа; меньше интервала.')}
        </Field>
        <Field data-invalid={!!errors.expectedStatusCodes}>
          <FieldLabel htmlFor="expectedStatusCodes">Ожидаемые коды</FieldLabel>
          <Input
            {...attrs('expectedStatusCodes')}
            {...register('expectedStatusCodes')}
            inputMode="numeric"
            autoComplete="off"
            className="min-h-11"
          />
          {info(
            'expectedStatusCodes',
            'HTTP-коды через запятую, например 200, 204.',
          )}
        </Field>
        <details
          open={advancedOpen}
          onToggle={(event) => setAdvancedOpen(event.currentTarget.open)}
        >
          <summary className="flex min-h-11 cursor-pointer items-center font-medium">
            Расширенные настройки
          </summary>
          <FieldGroup>
            <Field data-invalid={!!errors.headers}>
              <FieldLabel htmlFor="headers">Заголовки</FieldLabel>
              <textarea
                {...attrs('headers')}
                {...register('headers')}
                className="min-h-24 w-full rounded-lg border border-input bg-transparent p-3"
              />
              {info(
                'headers',
                'JSON-объект, например {"Accept":"application/json"}.',
              )}
            </Field>
            <Field data-invalid={!!errors.body}>
              <FieldLabel htmlFor="body">Тело запроса</FieldLabel>
              <textarea
                {...attrs('body')}
                {...register('body')}
                className="min-h-24 w-full rounded-lg border border-input bg-transparent p-3"
              />
              {info('body', 'Необязательное тело HTTP-запроса.')}
            </Field>
            <Field data-invalid={!!errors.keyword}>
              <FieldLabel htmlFor="keyword">Ключевое слово</FieldLabel>
              <Input
                {...attrs('keyword')}
                {...register('keyword')}
                className="min-h-11"
              />
              {info(
                'keyword',
                'Необязательный текст, который должен быть в ответе.',
              )}
            </Field>
          </FieldGroup>
        </details>
        <FieldError>{errors.root?.message}</FieldError>
        <Button type="submit" className="min-h-11" disabled={isSubmitting}>
          {isSubmitting ? 'Сохранение…' : 'Сохранить'}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          disabled={isSubmitting}
          onClick={onCancel}
        >
          Отмена
        </Button>
      </FieldGroup>
    </form>
  );
}

export function MonitorFormDialog({
  projectId,
  monitor,
}: {
  projectId: string;
  monitor?: Monitor;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [desktop, setDesktop] = useState(false);
  useEffect(() => {
    const media = window.matchMedia('(min-width: 768px)');
    const update = () => {
      if (!open) setDesktop(media.matches);
    };
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [open]);
  function changeOpen(next: boolean) {
    if (!pending) setOpen(next);
  }
  const title = monitor ? 'Редактировать монитор' : 'Добавить монитор';
  const trigger = (
    <Button
      type="button"
      variant={monitor ? 'outline' : 'default'}
      className="h-auto min-h-11 max-w-full whitespace-normal px-4"
    >
      {title}
    </Button>
  );
  const form = open ? (
    <MonitorForm
      projectId={projectId}
      monitor={monitor}
      onSaved={() => setOpen(false)}
      onCancel={() => setOpen(false)}
      onPendingChange={setPending}
    />
  ) : null;
  if (desktop)
    return (
      <Dialog open={open} onOpenChange={changeOpen}>
        <DialogTrigger render={trigger} />
        <DialogContent
          initialFocus={() => document.getElementById('monitor-form')}
          className="flex max-h-[90dvh] flex-col"
          showCloseButton={false}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>
              Настройте параметры HTTP-проверки.
            </DialogDescription>
          </DialogHeader>
          {form}
        </DialogContent>
      </Dialog>
    );
  return (
    <Drawer open={open} onOpenChange={changeOpen}>
      <DrawerPrimitive.VirtualKeyboardProvider>
        <DrawerTrigger render={trigger} />
        <DrawerContent
          initialFocus={() => document.getElementById('monitor-form')}
          style={{
            bottom: 'var(--drawer-keyboard-inset, 0px)',
            maxHeight:
              'calc(100dvh - var(--drawer-keyboard-inset, 0px) - 1rem)',
          }}
        >
          <DrawerHeader>
            <DrawerTitle>{title}</DrawerTitle>
            <DrawerDescription>
              Настройте параметры HTTP-проверки.
            </DrawerDescription>
          </DrawerHeader>
          {form}
        </DrawerContent>
      </DrawerPrimitive.VirtualKeyboardProvider>
    </Drawer>
  );
}
