import { BadRequestException, PipeTransform } from '@nestjs/common';
import type { ZodTypeAny, z } from 'zod';

/** Checks incoming data against a shared schema and gives friendly messages when it doesn't fit. */
export class ZodPipe<T extends ZodTypeAny> implements PipeTransform<unknown, z.infer<T>> {
  constructor(private readonly schema: T) {}

  transform(value: unknown): z.infer<T> {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      const issues = result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }));
      throw new BadRequestException({
        statusCode: 400,
        message: issues[0]?.message ?? 'Invalid request',
        code: 'VALIDATION_FAILED',
        issues,
      });
    }
    return result.data;
  }
}
