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
  constructor(private readonly schema?: z.ZodType) {}

  transform(value: unknown, metadata: ArgumentMetadata): unknown {
    const metatype: unknown = metadata.metatype;
    const schema =
      this.schema ??
      (typeof metatype === 'function' &&
      'schema' in metatype &&
      metatype.schema instanceof z.ZodType
        ? metatype.schema
        : undefined);
    if (!schema) return value;

    const result = schema.safeParse(value);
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
