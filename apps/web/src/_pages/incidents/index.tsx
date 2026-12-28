'use client';

import { useQuery } from '@tanstack/react-query';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  IncidentList,
  useIncidentPages,
  type IncidentFilter,
} from '@/entities/incidents';
import { fetchProjects } from '@/entities/projects';
import { useProjectRealtime } from '@/shared/realtime';
import { Button, EmptyState, ErrorState, Skeleton } from '@/shared/ui';
import { Field, FieldLabel } from '@/shared/ui/field';
import { NativeSelect, NativeSelectOption } from '@/shared/ui/native-select';

type StatusFilter = 'all' | 'open' | 'closed';

const filterLabels: Record<StatusFilter, string> = {
  all: 'Все',
  open: 'Открытые',
  closed: 'Закрытые',
};

function ProjectIncidents({ projectId }: { projectId: string }) {
  useProjectRealtime(projectId);
  const [status, setStatus] = useState<StatusFilter>('all');
  const filter: IncidentFilter = status === 'all' ? {} : { status };
  const incidents = useIncidentPages(projectId, filter);
  const items = incidents.data?.pages.flatMap((page) => page.items) ?? [];

  return (
    <section className="flex min-w-0 flex-col gap-5">
      <Field className="w-full sm:w-64">
        <FieldLabel htmlFor="incident-filter">Состояние</FieldLabel>
        <NativeSelect
          id="incident-filter"
          value={status}
          onChange={(event) => setStatus(event.target.value as StatusFilter)}
          className="w-full [&_select]:min-h-11"
        >
          {Object.entries(filterLabels).map(([value, label]) => (
            <NativeSelectOption key={value} value={value}>
              {label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Field>
      {incidents.isPending && (
        <div
          role="status"
          aria-label="Загрузка инцидентов"
          className="flex flex-col gap-3"
        >
          {[0, 1, 2].map((item) => (
            <Skeleton key={item} label="Инцидент" className="h-28" />
          ))}
        </div>
      )}
      {incidents.isError && !incidents.isFetchNextPageError && (
        <ErrorState onRetry={() => void incidents.refetch()} />
      )}
      {incidents.data &&
        (items.length ? (
          <IncidentList incidents={items} />
        ) : (
          <EmptyState
            title={
              status === 'all'
                ? 'Инцидентов не было'
                : 'Нет инцидентов с таким состоянием'
            }
            description={
              status === 'all'
                ? 'Когда монитор проекта станет недоступен, здесь появится инцидент.'
                : 'Выберите другое состояние.'
            }
          />
        ))}
      {incidents.isFetchingNextPage && (
        <Skeleton label="Загрузка следующих инцидентов" />
      )}
      {incidents.hasNextPage && (
        <Button
          type="button"
          variant="outline"
          className="min-h-11 self-start px-4"
          disabled={incidents.isFetching}
          onClick={() => void incidents.fetchNextPage()}
        >
          {incidents.isFetchingNextPage ? 'Загрузка…' : 'Загрузить ещё'}
        </Button>
      )}
      {incidents.isFetchNextPageError && (
        <ErrorState onRetry={() => void incidents.fetchNextPage()} />
      )}
    </section>
  );
}

export function IncidentsPage() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const selected = params.get('project') || null;
  const projects = useQuery({ queryKey: ['projects'], queryFn: fetchProjects });
  const projectId = selected ?? projects.data?.[0]?.id;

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
      <h1 className="text-3xl font-bold">Инциденты</h1>
      {projects.isPending && (
        <Skeleton
          label="Загрузка проектов"
          className="h-11 w-full sm:max-w-sm"
        />
      )}
      {projects.isError && (
        <ErrorState onRetry={() => void projects.refetch()} />
      )}
      {projects.isSuccess &&
        (projects.data.length === 0 ? (
          <EmptyState
            title="Проектов пока нет"
            description="Создайте проект и монитор, чтобы отслеживать инциденты."
          />
        ) : (
          <>
            <Field className="w-full sm:max-w-sm">
              <FieldLabel htmlFor="incident-project">Проект</FieldLabel>
              <NativeSelect
                id="incident-project"
                value={projectId ?? ''}
                onChange={(event) => selectProject(event.target.value)}
                className="w-full [&_select]:min-h-11"
              >
                {projectId &&
                  !projects.data.some(
                    (project) => project.id === projectId,
                  ) && (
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
            {projectId &&
            projects.data.some((project) => project.id === projectId) ? (
              <ProjectIncidents key={projectId} projectId={projectId} />
            ) : (
              <EmptyState
                title="Проект не найден"
                description="Выберите доступный проект из списка."
              />
            )}
          </>
        ))}
    </div>
  );
}
