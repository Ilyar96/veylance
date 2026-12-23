import { ProjectSchema, createCursorPageSchema } from '@veylance/contracts';
import { apiClient } from '@/shared/api/client';

const projectPageSchema = createCursorPageSchema(ProjectSchema);

export async function fetchProjects() {
  const projects = [];
  const seen = new Set<string>();
  let cursor: string | null = null;
  do {
    const query = new URLSearchParams({ limit: '100' });
    if (cursor) query.set('cursor', cursor);
    const response = await apiClient.request(`/api/projects?${query}`);
    const page = projectPageSchema.parse(await response.json());
    projects.push(...page.items);
    cursor = page.nextCursor;
    if (cursor && seen.has(cursor)) {
      throw new Error('API вернул повторяющийся курсор проектов.');
    }
    if (cursor) seen.add(cursor);
  } while (cursor);
  return projects;
}
