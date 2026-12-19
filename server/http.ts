import type { Request, Response, NextFunction } from 'express';
import { z, type ZodType } from 'zod';

export class HttpError extends Error {
  status: number;
  code: string | undefined;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const bad = (msg: string, code?: string) => new HttpError(400, msg, code);
export const notFound = (what = 'Record') => new HttpError(404, `${what} not found`);
export const forbidden = (msg = 'You do not have permission to do this', code?: string) => new HttpError(403, msg, code);

/** Validates a request body/query with a zod schema, returning friendly messages instead of crashing (old bug B4). */
export function parse<T>(schema: ZodType<T>, data: unknown): T {
  const r = schema.safeParse(data);
  if (!r.success) {
    const first = r.error.issues[0];
    const field = first?.path.join('.') || 'input';
    const missing = first?.code === 'invalid_type' && /undefined/.test(first.message);
    throw bad(missing ? `${field} is required` : `Invalid ${field}: ${first?.message ?? 'bad value'}`);
  }
  return r.data;
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (/UNIQUE constraint failed/.test(msg)) {
    const field = msg.split('.').pop();
    res.status(409).json({ error: `This ${field} is already used by another record` });
    return;
  }
  if (/FOREIGN KEY constraint failed/.test(msg)) {
    res.status(409).json({ error: 'This record is linked to other records and cannot be changed this way' });
    return;
  }
  console.error(new Date().toISOString(), err);
  res.status(500).json({ error: 'Unexpected server error. Details were written to the server log.' });
}

// Common zod pieces
export const zId = z.coerce.number().int().positive();
export const zCents = z.number().int();
export const zMoneyPos = z.number().int().nonnegative();
export const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD');
export const zOptText = z
  .string()
  .trim()
  .max(500)
  .optional()
  .nullable()
  .transform((v) => (v ? v : null));
