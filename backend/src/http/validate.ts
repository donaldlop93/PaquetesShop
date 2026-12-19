import type { ZodTypeAny, output } from 'zod';
import { HttpError } from './errors.js';

export function parseBody<S extends ZodTypeAny>(schema: S, body: unknown): output<S> {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw new HttpError(400, 'VALIDATION_ERROR');
  }
  return result.data;
}
