/**
 * Latest result of the project's CI workflow on `main`, read from GitHub's public REST API (no token).
 * It must never make the status page slow or fail: a hard timeout, a cache, and every problem (offline, rate
 * limited, odd answer) collapses to { state: 'unknown' }.
 */
export const REPO_URL = 'https://github.com/Saatwik-V/drug-interaction-risk-discovery';
export const CI_RUNS_URL =
  'https://api.github.com/repos/Saatwik-V/drug-interaction-risk-discovery/actions/workflows/ci.yml/runs?branch=main&status=completed&per_page=1';

export interface CiStatus {
  state: 'passing' | 'failing' | 'unknown';
  url?: string;
  at?: string;
}

export const CI_TIMEOUT_MS = 3000;
export const CI_CACHE_MS = 10 * 60 * 1000;
/** After a failed lookup, wait a little before asking again (unauthenticated GitHub calls are limited to 60 an hour). */
export const CI_FAILURE_CACHE_MS = 2 * 60 * 1000;

type FetchLike = (url: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

let cache: { at: number; ttl: number; value: CiStatus } | null = null;
export function resetCiCache(): void {
  cache = null;
}

const UNKNOWN: CiStatus = { state: 'unknown' };

function parseRun(body: unknown): CiStatus {
  const run = (body as { workflow_runs?: unknown[] } | null)?.workflow_runs?.[0] as
    | { conclusion?: string | null; html_url?: string; updated_at?: string; run_started_at?: string }
    | undefined;
  if (!run || typeof run.conclusion !== 'string') return UNKNOWN;
  const url = typeof run.html_url === 'string' && run.html_url.startsWith('https://github.com/') ? run.html_url : undefined;
  const at = typeof run.updated_at === 'string' ? run.updated_at : typeof run.run_started_at === 'string' ? run.run_started_at : undefined;
  const extra = { ...(url ? { url } : {}), ...(at ? { at } : {}) };
  if (run.conclusion === 'success') return { state: 'passing', ...extra };
  if (run.conclusion === 'failure' || run.conclusion === 'timed_out') return { state: 'failing', ...extra };
  return { state: 'unknown', ...extra };
}

export async function getCiStatus(options: { fetchImpl?: FetchLike; now?: number; timeoutMs?: number } = {}): Promise<CiStatus> {
  const now = options.now ?? Date.now();
  if (cache && now - cache.at < cache.ttl) return cache.value;
  const doFetch = options.fetchImpl ?? (globalThis.fetch as unknown as FetchLike | undefined);
  let value: CiStatus = UNKNOWN;
  let ok = false;
  if (doFetch) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? CI_TIMEOUT_MS);
    try {
      const res = await Promise.race([
        doFetch(CI_RUNS_URL, { signal: controller.signal, headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'rxgraph-status' } }),
        new Promise<never>((_, reject) => controller.signal.addEventListener('abort', () => reject(new Error('timeout')))),
      ]);
      if (res.ok) {
        value = parseRun(await res.json());
        ok = value.state !== 'unknown';
      }
    } catch {
      value = UNKNOWN;
    } finally {
      clearTimeout(timer);
    }
  }
  cache = { at: now, ttl: ok ? CI_CACHE_MS : CI_FAILURE_CACHE_MS, value };
  return value;
}
