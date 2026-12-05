import { z } from 'zod';

/** Ошибка отдельного поля: путь к полю в точечной нотации и сообщение. */
export const ErrorDetailSchema = z.object({
  path: z.string(),
  message: z.string().min(1),
});

export type ErrorDetail = z.infer<typeof ErrorDetailSchema>;

/** Единый формат тела ошибки HTTP API. */
export const ErrorResponseSchema = z.object({
  /** Стабильный машиночитаемый код, например `VALIDATION_FAILED`. */
  code: z.string().min(1),
  /** Сообщение для человека. */
  message: z.string().min(1),
  /** Ошибки отдельных полей; присутствуют только при ошибках валидации. */
  details: z.array(ErrorDetailSchema).optional(),
  /** Сквозной идентификатор запроса для поиска в логах. */
  correlationId: z.string().min(1),
});

export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
