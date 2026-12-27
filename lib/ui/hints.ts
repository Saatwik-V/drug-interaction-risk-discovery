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
