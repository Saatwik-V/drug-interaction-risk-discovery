'use client';

import { useCallback, useEffect, useState } from 'react';

/**
 * "Try this" hints: a pulsing dot on a control the visitor has not used yet.
 * Remembered per browser so a control that was used never pulses again.
 */
const KEY = 'rx-hints-used';

function readUsed(): string[] {
  try {
    return JSON.parse(window.localStorage.getItem(KEY) ?? '[]') as string[];
  } catch {
    return [];
  }
}

export function useHint(id: string): { show: boolean; used: () => void } {
  const [show, setShow] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage is only readable after mount
  useEffect(() => setShow(!readUsed().includes(id)), [id]);
  const used = useCallback(() => {
    setShow(false);
    try {
      const u = readUsed();
      if (!u.includes(id)) window.localStorage.setItem(KEY, JSON.stringify([...u, id]));
    } catch {
      /* ignore */
    }
  }, [id]);
  return { show, used };
}

/**
 * A note the visitor can close for good ("How to read this"). The choice is kept in localStorage; reading or
 * writing it can throw (private mode, blocked storage), and then the note simply shows again next time.
 * `dismissed` starts true until storage has been read, so a note that was closed never flashes open.
 */
const DISMISSED_KEY = 'rx-dismissed';

export function readDismissed(storage: Pick<Storage, 'getItem'> | null): string[] {
  try {
    const v = JSON.parse(storage?.getItem(DISMISSED_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function writeDismissed(storage: Pick<Storage, 'getItem' | 'setItem'> | null, id: string): void {
  try {
    const u = readDismissed(storage);
    if (!u.includes(id)) storage?.setItem(DISMISSED_KEY, JSON.stringify([...u, id]));
  } catch {
    /* ignore: the note shows again next visit */
  }
}

export function useDismissed(id: string): { dismissed: boolean; dismiss: () => void } {
  const [dismissed, setDismissed] = useState(true);
  useEffect(() => {
    let store: Storage | null = null;
    try { store = window.localStorage; } catch { store = null; }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage is only readable after mount
    setDismissed(readDismissed(store).includes(id));
  }, [id]);
  const dismiss = useCallback(() => {
    setDismissed(true);
    let store: Storage | null = null;
    try { store = window.localStorage; } catch { store = null; }
    writeDismissed(store, id);
  }, [id]);
  return { dismissed, dismiss };
}
