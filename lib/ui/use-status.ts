'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { SystemStatusResponse } from '@/lib/contracts/v2';
import { api } from '@/lib/ui/api';

/** Optional fields the lead is adding to the contract; read defensively until they land on main. */
export interface StatusExtras {
  ci?: { state: 'passing' | 'failing' | 'unknown'; url?: string; at?: string };
  app: SystemStatusResponse['app'] & { builtAt?: string; repoUrl?: string };
}
export type FullStatus = Omit<SystemStatusResponse, 'app'> & StatusExtras;

interface State {
  status: FullStatus | null;
  error: string | null;
  loading: boolean;
  checkedLocally: number | null;
}

let cache: { at: number; value: FullStatus } | null = null;

/** Loads GET /api/system/status once and refreshes it every `everyMs` (default 60 s). */
export function useSystemStatus(everyMs = 60_000) {
  const [state, setState] = useState<State>({ status: cache?.value ?? null, error: null, loading: !cache, checkedLocally: cache?.at ?? null });
  const abort = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    setState((s) => ({ ...s, loading: true }));
    try {
      const value = (await api.status(ac.signal)) as FullStatus;
      cache = { at: Date.now(), value };
      setState({ status: value, error: null, loading: false, checkedLocally: Date.now() });
    } catch (e) {
      if (ac.signal.aborted) return;
      setState((s) => ({
        ...s,
        loading: false,
        error: (e as Error).message || 'The status endpoint did not answer.',
      }));
    }
  }, []);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, everyMs);
    return () => {
      clearInterval(t);
      abort.current?.abort();
    };
  }, [refresh, everyMs]);

  return { ...state, refresh };
}

export type DotKind = 'ok' | 'warn' | 'bad' | 'off';
export function dotFor(state: string | undefined): DotKind {
  if (state === 'healthy' || state === 'operational') return 'ok';
  if (state === 'degraded') return 'warn';
  if (state === 'down') return 'bad';
  return 'off';
}
