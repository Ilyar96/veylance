import {
  BadRequestException,
  type ArgumentMetadata,
  type PipeTransform,
} from '@nestjs/common';
import type { ErrorDetail } from '@veylance/contracts';
import { z } from 'zod';

export class ValidationException extends BadRequestException {
  constructor(readonly details: ErrorDetail[]) {
    super('Invalid request');
  }
}

export class ZodValidationPipe implements PipeTransform {
  transform(value: unknown, metadata: ArgumentMetadata): unknown {
    const metatype: unknown = metadata.metatype;
    if (
      typeof metatype !== 'function' ||
      !('schema' in metatype) ||
      !(metatype.schema instanceof z.ZodType)
    ) {
      return value;
    }

    const result = metatype.schema.safeParse(value);
    if (!result.success) {
      throw new ValidationException(
        result.error.issues.map((issue) => ({
          path: issue.path.map(String).join('.'),
          message: issue.message,
        })),
      );
    }
    return result.data;
  }
}
