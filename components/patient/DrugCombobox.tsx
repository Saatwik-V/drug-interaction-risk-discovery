'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import type { DrugSummary } from '@/lib/contracts/v2';
import { api } from '@/lib/ui/api';

interface Props {
  label: string;
  placeholder?: string;
  /** Drug ids that cannot be picked (already prescribed), shown with a reason. */
  disabledIds?: Set<number>;
  disabledReason?: string;
  onPick: (d: DrugSummary) => void;
  autoFocus?: boolean;
  /** Clear the field after a pick (explorer) or keep the name (add medication). */
  clearOnPick?: boolean;
  id?: string;
}

/** Search-as-you-type drug picker backed by GET /api/drugs. Keyboard operable (arrows, Enter, Escape). */
export default function DrugCombobox({ label, placeholder = 'Search a drug, for example clarithromycin', disabledIds, disabledReason = 'already added', onPick, autoFocus, clearOnPick, id }: Props) {
  const uid = useId();
  const listId = `${uid}-list`;
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<DrugSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const wrap = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const ac = new AbortController();
    const t = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const r = await api.searchDrugs(q.trim(), 10, ac.signal);
        setItems(r.drugs ?? []);
        setActive(0);
      } catch (e) {
        if (!ac.signal.aborted) setError((e as Error).message || 'The drug search failed.');
      } finally {
        if (!ac.signal.aborted) setLoading(false);
      }
    }, q ? 140 : 0);
    return () => {
      clearTimeout(t);
      ac.abort();
    };
  }, [q, open]);

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, []);

  const pick = (d: DrugSummary) => {
    if (disabledIds?.has(d.id)) return;
    onPick(d);
    setQ(clearOnPick ? '' : d.name);
    setOpen(false);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(items.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter' && open && items[active]) {
      e.preventDefault();
      pick(items[active]);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div className="combo" ref={wrap}>
      <label className="form-label" htmlFor={id ?? `${uid}-in`}>{label}</label>
      <div className="combo-field">
        <Search size={15} aria-hidden="true" />
        <input
          id={id ?? `${uid}-in`}
          className="combo-input"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && items[active] ? `${uid}-o${items[active].id}` : undefined}
          autoComplete="off"
          autoFocus={autoFocus}
          placeholder={placeholder}
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onKeyDown={onKey}
        />
      </div>
      {open && (
        <ul id={listId} role="listbox" className="combo-list" aria-label={`${label} results`}>
          {loading && !items.length && <li className="combo-note">Searching</li>}
          {error && <li className="combo-note combo-error">{error}</li>}
          {!loading && !error && !items.length && <li className="combo-note">No drug matches &ldquo;{q}&rdquo;. Try the first letters of the generic name.</li>}
          {items.map((d, i) => {
            const off = disabledIds?.has(d.id);
            return (
              <li
                key={d.id}
                id={`${uid}-o${d.id}`}
                role="option"
                aria-selected={i === active}
                aria-disabled={off}
                className={`combo-opt${i === active ? ' active' : ''}${off ? ' off' : ''}`}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(d);
                }}
              >
                <span className="combo-name">{d.name}</span>
                <span className="combo-meta">
                  {off ? disabledReason : d.therapeuticClass ?? 'Unclassified'}
                  {!off && d.interactionCount != null ? `, ${d.interactionCount} documented ${d.interactionCount === 1 ? 'interaction' : 'interactions'}` : ''}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
