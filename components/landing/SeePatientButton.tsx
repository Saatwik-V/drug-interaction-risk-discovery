'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/ui/api';
import { useDemoInfo } from '@/lib/ui/use-demo';
import { useMagnet } from '@/lib/ui/use-magnet';
import { STORY_DOCTOR, STORY_PATIENT } from '@/lib/demo/story-regimen';

/**
 * On the public demo: signs in as the doctor who holds the story patient (the same public one-click login the
 * sign-in page offers) and opens that patient. Anywhere else it goes to the sign-in page.
 */
export default function SeePatientButton() {
  const router = useRouter();
  const { info } = useDemoInfo();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const magnet = useMagnet<HTMLButtonElement>();
  const account = info?.accounts.find((a) => a.username === STORY_DOCTOR);

  const open = async () => {
    if (!info || !account) {
      router.push('/login');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.login(account.username, info.password);
      const patient = (await api.patients()).find((p) => p.full_name === STORY_PATIENT);
      router.push(patient ? `/patients/${patient.patient_id}?explain=hydrochlorothiazide,losartan` : '/dashboard');
      router.refresh();
    } catch (e) {
      setError((e as Error).message || 'Sign-in failed.');
      setBusy(false);
    }
  };

  return (
    <>
      <button ref={magnet} type="button" className="btn btn-primary btn-lg magnet" onClick={open} disabled={busy} data-testid="see-patient">
        {busy ? 'Opening the screening' : account ? 'Open this screening' : 'Sign in to see a patient'}
      </button>
      {error && <span className="alert alert-error" role="alert">{error}</span>}
    </>
  );
}
