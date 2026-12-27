'use client';

import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import type { DrugSummary } from '@/lib/contracts/v2';
import DrugCombobox from '@/components/patient/DrugCombobox';
import { ApiFailure } from '@/lib/ui/api';

interface Props {
  disabledIds: Set<number>;
  onAdd: (drug: DrugSummary, dosage: string, frequency: string) => Promise<void>;
}

const FREQUENCIES = ['Once daily', 'Twice daily', 'Three times daily', 'At night', 'As needed'];

/** Plain-language messages for the errors a visitor can actually cause. */
export function explainAddError(e: unknown): string {
  if (e instanceof ApiFailure) {
    if (e.code === 'DEMO_LIMIT' || /limit/i.test(e.message)) return `${e.message} Remove a medicine first, then add this one.`;
    if (e.status === 409) return 'This patient is already taking that drug. Change its dosage in the table below instead.';
    if (e.status === 404) return 'That drug or patient was not found. Pick a drug from the list.';
    if (e.status === 401) return 'Your session ended. Sign in again to change medicines.';
    if (e.status === 403) return 'Your role cannot change this patient\u2019s medicines.';
    return e.message;
  }
  return 'The medicine was not added. Try again.';
}

export default function AddMedication({ disabledIds, onAdd }: Props) {
  const [drug, setDrug] = useState<DrugSummary | null>(null);
  const [dosage, setDosage] = useState('10 mg');
  const [frequency, setFrequency] = useState(FREQUENCIES[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!drug) {
      setError('Choose a drug from the list first.');
      return;
    }
    if (!dosage.trim()) {
      setError('Enter a dosage, for example 10 mg.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onAdd(drug, dosage.trim(), frequency);
      setDrug(null);
      setResetKey((k) => k + 1);
    } catch (err) {
      setError(explainAddError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="addmed" onSubmit={submit} data-testid="add-medication" noValidate>
      <div className="addmed-grid">
        <DrugCombobox key={resetKey} label="Add a medicine" id="add-drug" disabledIds={disabledIds} disabledReason="already prescribed" onPick={(d) => { setDrug(d); setError(null); }} />
        <div>
          <label className="form-label" htmlFor="add-dose">Dosage</label>
          <input id="add-dose" className="form-input" value={dosage} onChange={(e) => setDosage(e.target.value)} maxLength={100} />
        </div>
        <div>
          <label className="form-label" htmlFor="add-freq">How often</label>
          <select id="add-freq" className="form-select" value={frequency} onChange={(e) => setFrequency(e.target.value)}>
            {FREQUENCIES.map((f) => <option key={f}>{f}</option>)}
          </select>
        </div>
        <button type="submit" className="btn btn-primary addmed-btn" disabled={busy} data-testid="add-submit">
          <Plus size={15} /> {busy ? 'Adding and re-screening' : drug ? `Add ${drug.name}` : 'Add medicine'}
        </button>
      </div>
      {error && <div className="alert alert-error addmed-error" role="alert">{error}</div>}
    </form>
  );
}
