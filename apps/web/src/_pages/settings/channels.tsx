'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ApiError } from '@/shared/api/client';
import { Button, EmptyState, ErrorState, Skeleton } from '@/shared/ui';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/shared/ui/alert-dialog';
import { Badge } from '@/shared/ui/badge';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/shared/ui/card';
import { FieldError } from '@/shared/ui/field';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/shared/ui/table';
import {
  createTelegramLink,
  deleteChannel,
  fetchChannels,
  fetchTelegramAvailability,
  fetchTelegramLinkStatus,
  setChannelEnabled,
  testChannel,
  type Channel,
  type TelegramLink,
} from './api';
import { EmailFormDialog } from './email-form';

function TelegramConnect({ projectId }: { projectId: string }) {
  const queryClient = useQueryClient();
  const [link, setLink] = useState<TelegramLink | null>(null);
  const availability = useQuery({
    queryKey: ['telegram-availability'],
    queryFn: fetchTelegramAvailability,
  });
  const create = useMutation({
    mutationFn: () => createTelegramLink(projectId),
    onSuccess: setLink,
    onError: (error) => {
      if (error instanceof ApiError && error.status === 503) {
        void queryClient.invalidateQueries({
          queryKey: ['telegram-availability'],
        });
      }
    },
  });
  const status = useQuery({
    queryKey: ['telegram-link', projectId, link?.id],
    queryFn: () => {
      if (!link) throw new Error('Ссылка Telegram отсутствует.');
      return fetchTelegramLinkStatus(projectId, link.id);
    },
    enabled: link !== null,
    refetchInterval: (query) =>
      query.state.data?.state === 'connected' ||
      query.state.data?.state === 'expired'
        ? false
        : 3000,
  });
  useEffect(() => {
    if (status.data?.state === 'connected') {
      void queryClient.invalidateQueries({ queryKey: ['channels', projectId] });
    }
  }, [status.data?.state, projectId, queryClient]);

  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        type="button"
        variant="outline"
        className="min-h-11"
        disabled={
          availability.isPending ||
          !availability.data?.available ||
          create.isPending
        }
        onClick={() => create.mutate()}
      >
        {create.isPending
          ? 'Создание ссылки…'
          : link
            ? 'Получить новую ссылку Telegram'
            : 'Добавить Telegram'}
      </Button>
      {availability.isError && (
        <ErrorState onRetry={() => void availability.refetch()} />
      )}
      {availability.data && !availability.data.available && (
        <p>Telegram недоступен: бот не настроен на сервере.</p>
      )}
      {create.isError && (
        <FieldError>
          {create.error instanceof ApiError && create.error.status === 503
            ? 'Telegram недоступен: бот не настроен на сервере.'
            : 'Не удалось создать ссылку. Попробуйте снова.'}
        </FieldError>
      )}
      {link &&
        status.data?.state !== 'connected' &&
        status.data?.state !== 'expired' && (
          <>
            <a
              className="inline-flex min-h-11 items-center underline"
              href={link.url}
              target="_blank"
              rel="noopener noreferrer"
            >
              Открыть Telegram
            </a>
            <p role="status">Ожидаем привязку чата в Telegram.</p>
          </>
        )}
      {link && status.isError && (
        <ErrorState onRetry={() => void status.refetch()} />
      )}
      {status.data?.state === 'expired' && (
        <p>Ссылка истекла. Получите новую ссылку.</p>
      )}
      {status.data?.state === 'connected' && (
        <p role="status">Telegram подключён.</p>
      )}
    </div>
  );
}

function ChannelActions({ channel }: { channel: Channel }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const refresh = () =>
    queryClient.invalidateQueries({
      queryKey: ['channels', channel.projectId],
    });
  const toggle = useMutation({
    mutationFn: () => setChannelEnabled(channel.id, !channel.enabled),
    onSuccess: refresh,
    onError: () => toast.error('Не удалось изменить состояние канала.'),
  });
  const test = useMutation({
    mutationFn: () => testChannel(channel.id),
    onSuccess: () => toast.success('Тестовое сообщение поставлено в очередь.'),
    onError: () =>
      toast.error('Не удалось поставить тестовое сообщение в очередь.'),
  });
  const remove = useMutation({
    mutationFn: () => deleteChannel(channel.id),
    onSuccess: async () => {
      setOpen(false);
      await refresh();
    },
  });
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        type="button"
        variant="outline"
        className="min-h-11"
        disabled={toggle.isPending}
        onClick={() => toggle.mutate()}
      >
        {channel.enabled ? 'Выключить' : 'Включить'}
      </Button>
      <Button
        type="button"
        variant="outline"
        className="min-h-11"
        disabled={test.isPending}
        onClick={() => test.mutate()}
      >
        {test.isPending ? 'Отправка…' : 'Тестовая отправка'}
      </Button>
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogTrigger
          render={
            <Button type="button" variant="outline" className="min-h-11" />
          }
        >
          Удалить
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Удалить канал?</AlertDialogTitle>
            <AlertDialogDescription>
              Уведомления в этот канал больше не будут отправляться.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {remove.isError && <FieldError>Не удалось удалить канал.</FieldError>}
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11" disabled={remove.isPending}>
              Отмена
            </AlertDialogCancel>
            <Button
              type="button"
              variant="destructive"
              className="min-h-11"
              disabled={remove.isPending}
              onClick={() => remove.mutate()}
            >
              {remove.isPending ? 'Удаление…' : 'Удалить'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function ChannelStatus({ channel }: { channel: Channel }) {
  const reason =
    channel.disabledReason === 'SMTP_RECIPIENT_REJECTED'
      ? 'Почтовый сервер отклонил получателя.'
      : channel.disabledReason === 'TELEGRAM_CHAT_UNAVAILABLE'
        ? 'Чат Telegram недоступен или бот заблокирован.'
        : channel.disabledReason;
  return (
    <div className="flex flex-col items-start gap-2">
      <Badge variant={channel.enabled ? 'up' : 'secondary'}>
        {channel.enabled ? 'Включён' : 'Выключен'}
      </Badge>
      {!channel.enabled &&
        channel.disabledReason &&
        channel.disabledReason !== 'manual' && (
          <p className="break-all">Отключён системой: {reason}</p>
        )}
    </div>
  );
}

function address(channel: Channel) {
  return channel.type === 'email'
    ? channel.settings.email
    : channel.settings.chatId;
}

function ChannelList({ channels }: { channels: Channel[] }) {
  return (
    <>
      <div className="flex flex-col gap-3 md:hidden">
        {channels.map((channel) => (
          <Card key={channel.id} className="@container min-w-0">
            <CardHeader>
              <CardTitle>
                {channel.type === 'email' ? 'Email' : 'Telegram'}
              </CardTitle>
              <CardDescription className="break-all">
                {address(channel)}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <ChannelStatus channel={channel} />
              <ChannelActions channel={channel} />
            </CardContent>
          </Card>
        ))}
      </div>
      <div className="hidden min-w-0 md:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Канал</TableHead>
              <TableHead>Получатель</TableHead>
              <TableHead>Состояние</TableHead>
              <TableHead>Действия</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {channels.map((channel) => (
              <TableRow key={channel.id}>
                <TableCell>
                  {channel.type === 'email' ? 'Email' : 'Telegram'}
                </TableCell>
                <TableCell className="whitespace-normal break-all">
                  {address(channel)}
                </TableCell>
                <TableCell className="whitespace-normal">
                  <ChannelStatus channel={channel} />
                </TableCell>
                <TableCell className="whitespace-normal">
                  <ChannelActions channel={channel} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </>
  );
}

export function ProjectChannels({ projectId }: { projectId: string }) {
  const channels = useQuery({
    queryKey: ['channels', projectId],
    queryFn: () => fetchChannels(projectId),
  });
  return (
    <section className="flex min-w-0 flex-col gap-5">
      <h2 className="text-xl font-semibold">Каналы уведомлений</h2>
      <div className="flex flex-wrap items-start gap-3">
        <EmailFormDialog projectId={projectId} />
        <TelegramConnect projectId={projectId} />
      </div>
      {channels.isPending && <Skeleton label="Загрузка каналов" />}
      {channels.isError && (
        <ErrorState onRetry={() => void channels.refetch()} />
      )}
      {channels.isSuccess &&
        (channels.data.length ? (
          <ChannelList channels={channels.data} />
        ) : (
          <EmptyState
            title="Каналов нет"
            description="Уведомления не приходят. Добавьте канал для этого проекта."
          />
        ))}
    </section>
  );
}
