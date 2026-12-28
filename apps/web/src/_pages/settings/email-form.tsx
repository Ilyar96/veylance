'use client';

import { Drawer as DrawerPrimitive } from '@base-ui/react/drawer';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { EmailSettingsSchema } from '@veylance/contracts';
import { useEffect, useState } from 'react';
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
import { Field, FieldError, FieldGroup, FieldLabel } from '@/shared/ui/field';
import { Input } from '@/shared/ui/input';
import { createEmailChannel } from './api';

export function EmailForm({
  projectId,
  close,
  onPendingChange,
}: {
  projectId: string;
  close: () => void;
  onPendingChange?: (pending: boolean) => void;
}) {
  const [email, setEmail] = useState('');
  const [invalid, setInvalid] = useState(false);
  const queryClient = useQueryClient();
  const create = useMutation({
    mutationFn: (value: string) => createEmailChannel(projectId, value),
    onSuccess: async () => {
      await queryClient.invalidateQueries({
        queryKey: ['channels', projectId],
      });
      close();
    },
    onSettled: () => onPendingChange?.(false),
  });
  return (
    <form
      id="email-channel-form"
      tabIndex={-1}
      noValidate
      className="min-h-0 overflow-y-auto p-4 pb-[max(1rem,env(safe-area-inset-bottom))]"
      onSubmit={(event) => {
        event.preventDefault();
        const parsed = EmailSettingsSchema.safeParse({ email });
        setInvalid(!parsed.success);
        if (parsed.success) {
          onPendingChange?.(true);
          create.mutate(parsed.data.email);
        }
      }}
    >
      <FieldGroup>
        <Field data-invalid={invalid}>
          <FieldLabel htmlFor="channel-email">Email</FieldLabel>
          <Input
            id="channel-email"
            type="email"
            inputMode="email"
            autoComplete="email"
            className="min-h-11"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            aria-invalid={invalid}
            aria-describedby={invalid ? 'channel-email-error' : undefined}
          />
          {invalid && (
            <FieldError id="channel-email-error">
              Введите корректный email длиной не более 254 символов.
            </FieldError>
          )}
        </Field>
        {create.isError && <FieldError>Не удалось добавить канал.</FieldError>}
        <Button type="submit" className="min-h-11" disabled={create.isPending}>
          {create.isPending ? 'Сохранение…' : 'Добавить'}
        </Button>
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          disabled={create.isPending}
          onClick={close}
        >
          Отмена
        </Button>
      </FieldGroup>
    </form>
  );
}

export function EmailFormDialog({ projectId }: { projectId: string }) {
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
  const trigger = (
    <Button type="button" className="min-h-11">
      Добавить email
    </Button>
  );
  const form = open ? (
    <EmailForm
      projectId={projectId}
      close={() => setOpen(false)}
      onPendingChange={setPending}
    />
  ) : null;
  if (desktop) {
    return (
      <Dialog open={open} onOpenChange={changeOpen}>
        <DialogTrigger render={trigger} />
        <DialogContent
          initialFocus={() => document.getElementById('email-channel-form')}
          className="flex max-h-[90dvh] flex-col"
          showCloseButton={false}
        >
          <DialogHeader>
            <DialogTitle>Добавить email</DialogTitle>
            <DialogDescription>
              Укажите адрес для уведомлений проекта.
            </DialogDescription>
          </DialogHeader>
          {form}
        </DialogContent>
      </Dialog>
    );
  }
  return (
    <Drawer open={open} onOpenChange={changeOpen}>
      <DrawerPrimitive.VirtualKeyboardProvider>
        <DrawerTrigger render={trigger} />
        <DrawerContent
          initialFocus={() => document.getElementById('email-channel-form')}
          style={{
            bottom: 'var(--drawer-keyboard-inset, 0px)',
            maxHeight:
              'calc(100dvh - var(--drawer-keyboard-inset, 0px) - 1rem)',
          }}
        >
          <DrawerHeader>
            <DrawerTitle>Добавить email</DrawerTitle>
            <DrawerDescription>
              Укажите адрес для уведомлений проекта.
            </DrawerDescription>
          </DrawerHeader>
          {form}
        </DrawerContent>
      </DrawerPrimitive.VirtualKeyboardProvider>
    </Drawer>
  );
}
