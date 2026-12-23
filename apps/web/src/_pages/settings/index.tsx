'use client';

import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { fetchProjects } from '@/entities/projects';
import { EmptyState, ErrorState, Skeleton } from '@/shared/ui';
import { Field, FieldLabel } from '@/shared/ui/field';
import { NativeSelect, NativeSelectOption } from '@/shared/ui/native-select';
import { ProjectChannels } from './channels';

export function SettingsPage() {
  const [selected, setSelected] = useState<string | null>(null);
  const projects = useQuery({ queryKey: ['projects'], queryFn: fetchProjects });
  const projectId = selected ?? projects.data?.[0]?.id;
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
              onChange={(event) => setSelected(event.target.value)}
              className="w-full [&_select]:min-h-11"
            >
              {projects.data.map((project) => (
                <NativeSelectOption key={project.id} value={project.id}>
                  {project.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <ProjectChannels key={projectId} projectId={projectId} />
        </>
      )}
    </div>
  );
}
