import { z } from 'zod';

/** Идентификатор сущности: UUID в строковом виде. */
export const IdSchema = z.uuid();

export type Id = z.infer<typeof IdSchema>;
