'use client';

import { useQuery } from '@tanstack/react-query';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect } from 'react';
import { fetchProjects } from '@/entities/projects';
import { EmptyState, ErrorState, Skeleton } from '@/shared/ui';
import { Field, FieldLabel } from '@/shared/ui/field';
import { NativeSelect, NativeSelectOption } from '@/shared/ui/native-select';
import { ProjectChannels } from './channels';

export function SettingsPage() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const selected = params.get('project') || null;
  const projects = useQuery({ queryKey: ['projects'], queryFn: fetchProjects });
  const projectId = selected ?? projects.data?.[0]?.id;
  const available = projects.data?.some((project) => project.id === projectId);

  function selectProject(id: string) {
    const next = new URLSearchParams(params.toString());
    next.set('project', id);
    router.replace(`${pathname}?${next}`);
  }

  useEffect(() => {
    if (!selected && projectId) {
      const next = new URLSearchParams(params.toString());
      next.set('project', projectId);
      router.replace(`${pathname}?${next}`);
    }
  }, [selected, projectId, params, pathname, router]);
  return (
    <div className="flex min-w-0 flex-col gap-8">
      <h1 className="text-3xl font-bold">Настройки</h1>
      {projects.isPending && <Skeleton label="Загрузка проектов" />}
      {projects.isError && (
        <ErrorState onRetry={() => void projects.refetch()} />
      )}
      {projects.isSuccess && projects.data.length === 0 && (
        <EmptyState
          title="Проектов пока нет"
          description="Создайте проект, чтобы настроить уведомления."
        />
      )}
      {projects.isSuccess && projectId && (
        <>
          <Field className="w-full sm:max-w-sm">
            <FieldLabel htmlFor="settings-project">Проект</FieldLabel>
            <NativeSelect
              id="settings-project"
              value={projectId}
              onChange={(event) => selectProject(event.target.value)}
              className="w-full [&_select]:min-h-11"
            >
              {!available && (
                <NativeSelectOption value={projectId}>
                  Проект не найден
                </NativeSelectOption>
              )}
              {projects.data.map((project) => (
                <NativeSelectOption key={project.id} value={project.id}>
                  {project.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          {available ? (
            <ProjectChannels key={projectId} projectId={projectId} />
          ) : (
            <EmptyState
              title="Проект не найден"
              description="Выберите доступный проект из списка."
            />
          )}
        </>
      )}
    </div>
  );
}
