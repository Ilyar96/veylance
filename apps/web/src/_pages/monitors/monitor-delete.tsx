'use client';

import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { Monitor } from '@veylance/contracts';
import { useState } from 'react';
import { apiClient } from '@/shared/api/client';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/shared/ui/alert-dialog';
import { Button } from '@/shared/ui/button';
import { FieldError } from '@/shared/ui/field';

export function MonitorDelete({ monitor }: { monitor: Monitor }) {
  const [open, setOpen] = useState(false);
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: () =>
      apiClient.request(`/api/monitors/${encodeURIComponent(monitor.id)}`, {
        method: 'DELETE',
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['monitors', monitor.projectId],
        }),
        queryClient.invalidateQueries({
          queryKey: ['monitor-statuses', monitor.projectId],
        }),
        queryClient.invalidateQueries({ queryKey: ['monitor', monitor.id] }),
      ]);
      setOpen(false);
    },
  });
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger
        render={
          <Button type="button" variant="outline" className="min-h-11 px-4" />
        }
      >
        Удалить
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Удалить монитор?</AlertDialogTitle>
          <AlertDialogDescription>
            Монитор «{monitor.name}» будет удалён. Это действие нельзя отменить.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {remove.isError && (
          <FieldError>
            {remove.error instanceof Error
              ? remove.error.message
              : 'Не удалось удалить монитор.'}
          </FieldError>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11">Отмена</AlertDialogCancel>
          <AlertDialogAction
            type="button"
            variant="destructive"
            className="min-h-11"
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            {remove.isPending ? 'Удаление…' : 'Удалить'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
