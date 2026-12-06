import { z } from 'zod';
import { IdSchema, IsoDateTimeSchema } from '../common/index.js';

const ProjectNameSchema = z.string().trim().min(1).max(200);

export const CreateProjectRequestSchema = z.object({
  name: ProjectNameSchema,
});
export const UpdateProjectRequestSchema = CreateProjectRequestSchema;
export const ProjectSchema = z.object({
  id: IdSchema,
  name: ProjectNameSchema,
  createdAt: IsoDateTimeSchema,
  updatedAt: IsoDateTimeSchema,
});

export type CreateProjectRequest = z.infer<typeof CreateProjectRequestSchema>;
export type UpdateProjectRequest = z.infer<typeof UpdateProjectRequestSchema>;
export type Project = z.infer<typeof ProjectSchema>;
