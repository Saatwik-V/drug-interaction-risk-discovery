import { ApiError } from '../api/errors';

/** What the user is told when the graph database cannot be reached. */
export const GRAPH_WAKING_MESSAGE = 'The graph database is waking up, try again in a minute.';

/**
 * The graph database could not be reached (paused, still resuming, network, timeout).
 * Its message is safe to show; the real driver error is only written to the server log.
 * `code` lets the browser show the friendly "waking up" state instead of a red error.
 */
export class GraphUnavailableError extends ApiError {
  readonly code = 'GRAPH_UNAVAILABLE';
  constructor(message = GRAPH_WAKING_MESSAGE) {
    super(message, 503);
    this.name = 'GraphUnavailableError';
  }
}

/**
 * True when a Neo4j driver error means the database is unreachable (as opposed to a bad
 * query, a wrong password or a constraint violation, which must not be hidden behind
 * "waking up"). The driver reports connectivity problems with the codes ServiceUnavailable
 * and SessionExpired, or with the generic code "N/A" plus a message such as
 * "Connection acquisition timed out". An error code that starts with "Neo." came from the
 * server, so the server was reachable.
 */
export function isGraphUnreachable(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const e = err as { code?: unknown; message?: unknown };
  const code = typeof e.code === 'string' ? e.code : '';
  const message = typeof e.message === 'string' ? e.message.toLowerCase() : '';
  if (code === 'ServiceUnavailable' || code === 'SessionExpired') return true;
  if (/^Neo\.TransientError\.General\.DatabaseUnavailable/.test(code)) return true;
  if (code.startsWith('Neo.')) return false;
  return /acquisition timed out|connection timeout|timed out|econnrefused|enotfound|eai_again|etimedout|econnreset|socket hang up|could not perform discovery|no routing servers|failed to connect/.test(
    message
  );
}
