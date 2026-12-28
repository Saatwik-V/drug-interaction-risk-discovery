/**
 * Shared helpers for API route handlers.
 *
 * The goal is that no route ever returns a raw exception message to the
 * browser. Errors we created ourselves (AuthError, ApiError, validation) carry
 * safe messages; everything else becomes a generic message and the real error
 * is written to the server log.
 */
import { NextRequest, NextResponse } from 'next/server';
import { ZodError, ZodType } from 'zod';
import { AuthError } from '../auth/errors';
import { ConfigError } from '../config/env';
import { ApiError } from './errors';
import { GraphUnavailableError } from '../neo4j/errors';
import { DemoLimitError, DemoRestrictedError } from '../demo/demo-mode';

export { ApiError };

const MAX_BODY_BYTES = 64 * 1024;

/** Parse and validate a JSON body. Throws ApiError(400) with a safe message on any problem. */
export async function parseBody<T>(request: NextRequest, schema: ZodType<T>): Promise<T> {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > MAX_BODY_BYTES) throw new ApiError('Request body too large.', 413);

  let raw: unknown;
  try {
    const text = await request.text();
    if (text.length > MAX_BODY_BYTES) throw new ApiError('Request body too large.', 413);
    raw = text.trim() === '' ? {} : JSON.parse(text);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError('Request body must be valid JSON.', 400);
  }
  return schema.parse(raw);
}

/** Like parseBody but returns `undefined` for an empty body (optional-body endpoints). */
export async function parseOptionalBody<T>(request: NextRequest, schema: ZodType<T>): Promise<T> {
  return parseBody(request, schema);
}

/** Map PostgreSQL SQLSTATE codes to a status and a message that is safe to show. */
function mapPgError(code: string): { status: number; message: string } | null {
  switch (code) {
    case '23505':
      return { status: 409, message: 'That record already exists.' };
    case '23503':
      return { status: 409, message: 'The record refers to something that does not exist, or is still in use.' };
    case '23514':
      return { status: 400, message: 'The database rejected the value because it breaks a data rule.' };
    case '23502':
    case '22P02':
    case '22007':
    case '22008':
    case '22001':
      return { status: 400, message: 'One of the values is missing or has the wrong format.' };
    case '42501':
      return { status: 403, message: 'The database denied this operation for your role.' };
    default:
      return null;
  }
}

export function errorResponse(message: string, status: number, extra: Record<string, unknown> = {}): NextResponse {
  return NextResponse.json({ success: false, error: message, ...extra }, { status });
}

/** Turn any thrown value into a safe JSON response. Use in every route's catch block. */
export function toErrorResponse(error: unknown): NextResponse {
  if (error instanceof AuthError) {
    return errorResponse(error.message, error.statusCode);
  }
  if (error instanceof GraphUnavailableError) {
    // 503 + a stable code: the browser shows the "waking up" state instead of a red error.
    const res = errorResponse(error.message, 503, { code: error.code, retryable: true });
    res.headers.set('Retry-After', '30');
    return res;
  }
  if (error instanceof DemoRestrictedError) {
    return errorResponse(error.message, 403, {
      code: error.code,
      action: error.action,
      explanation: error.explanation,
      wouldRun: error.wouldRun,
    });
  }
  if (error instanceof DemoLimitError) {
    return errorResponse(error.message, error.status, { code: error.code });
  }
  if (error instanceof ApiError) {
    return errorResponse(error.message, error.status);
  }
  if (error instanceof ZodError) {
    return errorResponse('Invalid request.', 400, {
      issues: error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  if (error instanceof ConfigError) {
    console.error('[config]', error.message);
    return errorResponse('The server is not configured correctly.', 500);
  }
  const code = (error as { code?: unknown })?.code;
  if (typeof code === 'string') {
    const mapped = mapPgError(code);
    if (mapped) return errorResponse(mapped.message, mapped.status, { code });
  }
  console.error('[api] unexpected error:', error);
  return errorResponse('Internal server error.', 500);
}
