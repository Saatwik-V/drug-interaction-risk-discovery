/**
 * One retry for "could not connect" errors.
 *
 * A Neon project that has been idle for 5 minutes suspends its compute. The first
 * connection after that wakes it, which takes a few hundred milliseconds and up to about
 * two seconds. Usually the pool's connect timeout (5 s) is long enough; sometimes the
 * first attempt still fails (refused, reset by the proxy, DNS hiccup). A single retry
 * covers that without hiding a database that is really down.
 *
 * Only errors that happen BEFORE a statement is sent are retried. Retrying "connection
 * terminated" in the middle of an INSERT could write the row twice, so those are not listed.
 */

const CONNECT_PHASE_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ETIMEDOUT']);
// SQLSTATE 57P03 = cannot_connect_now (the server is starting up); 08001/08004/08006 = connection exceptions
const CONNECT_PHASE_SQLSTATES = new Set(['57P03', '08001', '08004']);
const CONNECT_PHASE_MESSAGES = [
  'timeout exceeded when trying to connect',
  'connection terminated due to connection timeout',
];

export function isRetryableConnectError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const e = err as { code?: unknown; syscall?: unknown; message?: unknown };
  if (typeof e.code === 'string') {
    if (CONNECT_PHASE_SQLSTATES.has(e.code)) return true;
    if (CONNECT_PHASE_CODES.has(e.code)) return e.code === 'ETIMEDOUT' ? e.syscall === 'connect' : true;
  }
  const message = typeof e.message === 'string' ? e.message.toLowerCase() : '';
  return CONNECT_PHASE_MESSAGES.some((m) => message.includes(m));
}

export interface RetryOptions {
  retries?: number;
  delayMs?: number;
  /**
   * Also retry "connection terminated unexpectedly". That message can come from a statement that
   * was already sent, so it is only accepted when `work` is just pool.connect() (nothing sent yet).
   */
  connectOnly?: boolean;
  sleep?: (ms: number) => Promise<void>;
  onRetry?: (err: unknown, attempt: number) => void;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function withConnectRetry<T>(work: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const { retries = 1, delayMs = 300, connectOnly = false, sleep = defaultSleep, onRetry } = options;
  for (let attempt = 0; ; attempt++) {
    try {
      return await work();
    } catch (err) {
      const message = String((err as { message?: unknown })?.message ?? '').toLowerCase();
      const retryable =
        isRetryableConnectError(err) || (connectOnly && message.includes('connection terminated unexpectedly'));
      if (!retryable || attempt >= retries) throw err;
      onRetry?.(err, attempt + 1);
      await sleep(delayMs);
    }
  }
}
