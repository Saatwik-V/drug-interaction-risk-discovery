'use client';

import { useEffect, useState } from 'react';
import type { DemoAccount } from '@/lib/contracts/v2';
import { api } from '@/lib/ui/api';

export interface DemoInfo {
  accounts: DemoAccount[];
  password: string;
  restrictions: string[];
  /** True when only the older single-account endpoint exists (/api/demo/info). */
  legacy: boolean;
  limits?: { maxPatients: number; maxPrescriptionsPerPatient: number };
}

/** Public demo accounts: the v2 chooser endpoint, or the single demo doctor from /api/demo/info on older servers. */
export function useDemoInfo() {
  const [info, setInfo] = useState<DemoInfo | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      const v2 = await api.demoAccounts();
      if (!live) return;
      if (v2) {
        setInfo({ accounts: v2.accounts, password: v2.password, restrictions: v2.restrictions ?? [], legacy: false });
        setLoaded(true);
        return;
      }
      try {
        const res = await fetch('/api/demo/info');
        const body = res.ok ? await res.json() : null;
        if (live && body?.demo && body.account) {
          const a = body.account as { username: string; password: string; limits?: DemoInfo['limits'] };
          setInfo({
            accounts: [{ username: a.username, role: 'DOCTOR', displayName: a.username, title: 'Demo doctor', blurb: 'The public demo doctor account.' }],
            password: a.password,
            restrictions: [
              `The demo allows at most ${a.limits?.maxPatients ?? '?'} patients and ${a.limits?.maxPrescriptionsPerPatient ?? '?'} prescriptions per patient.`,
              'All data is synthetic. Not medical advice.',
            ],
            legacy: true,
            limits: a.limits,
          });
        }
      } catch {
        /* not a demo server */
      }
      if (live) setLoaded(true);
    })();
    return () => {
      live = false;
    };
  }, []);

  return { info, loaded };
}
