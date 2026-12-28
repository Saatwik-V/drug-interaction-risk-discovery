'use client';

/** Tiny persisted state for the guided tour (sessionStorage, so it ends with the browser tab). */
export interface TourState {
  active: boolean;
  step: number;
  patientId?: number;
}
export const TOUR_KEY = 'rx-tour';
export const TOUR_EVENT = 'rx-tour-change';

export function readTour(): TourState {
  if (typeof window === 'undefined') return { active: false, step: 0 };
  try {
    const raw = window.sessionStorage.getItem(TOUR_KEY);
    return raw ? (JSON.parse(raw) as TourState) : { active: false, step: 0 };
  } catch {
    return { active: false, step: 0 };
  }
}
export const TOUR_SEEN_KEY = 'rx-tour-seen';
export function hasSeenTour(): boolean {
  try {
    return window.localStorage.getItem(TOUR_SEEN_KEY) === '1';
  } catch {
    return true; // storage blocked: do not nag
  }
}
export function markTourSeen() {
  try {
    window.localStorage.setItem(TOUR_SEEN_KEY, '1');
  } catch {
    /* ignore */
  }
}

export function writeTour(s: TourState) {
  try {
    window.sessionStorage.setItem(TOUR_KEY, JSON.stringify(s));
  } catch {
    /* storage blocked: the tour simply does not persist */
  }
  window.dispatchEvent(new Event(TOUR_EVENT));
}
export const startTour = (signedIn = false) => {
  markTourSeen();
  writeTour({ active: true, step: signedIn ? 1 : 0 });
};
export const stopTour = () => writeTour({ active: false, step: 0 });

/** Events the tour sends to the page it is driving (the page listens and acts on its own state). */
export const TOUR_ACTION = 'rx-tour-action';
export interface TourActionDetail {
  action: 'add-medicine';
  candidates: string[];
  done: (result: { ok: boolean; drug?: string; message?: string }) => void;
}
