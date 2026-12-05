import { z } from 'zod';

/** Момент времени в ISO 8601 со смещением, например `2026-12-05T10:00:00Z`. */
export const IsoDateTimeSchema = z.iso.datetime({ offset: true });

export type IsoDateTime = z.infer<typeof IsoDateTimeSchema>;
