import { describe, it, expect } from 'vitest';
import { appReducer } from './app-reducer';
import { makeAppState } from '../test/app-state';
import type { FastingSession, WeightEntry } from '../types';

const weight = (id: string): WeightEntry => ({ id, weight: 70, unit: 'kg', date: '2026-01-01', createdAt: 1 });

describe('appReducer - APPLY_REMOTE', () => {
  it('replaces only the slices it is given', () => {
    const state = makeAppState({ weightEntries: [weight('a')], theme: 'dark', appMode: 'adult' });
    const next = appReducer(state, { type: 'APPLY_REMOTE', payload: { weightEntries: [weight('b')] } });
    expect(next.weightEntries.map((w) => w.id)).toEqual(['b']);
    expect(next.theme).toBe('dark'); // per-device settings are untouched
    expect(next.appMode).toBe('adult');
    expect(next.foodEntries).toBe(state.foodEntries);
  });

  it('makes the active fast follow the synced list, so a fast started elsewhere shows here and a finished one stops', () => {
    const running: FastingSession = { id: 'f1', startTime: 1, endTime: null, targetHours: 16 };
    const withFast = appReducer(makeAppState(), { type: 'APPLY_REMOTE', payload: { fastingSessions: [running] } });
    expect(withFast.activeFastingId).toBe('f1');
    const finished = appReducer(withFast, { type: 'APPLY_REMOTE', payload: { fastingSessions: [{ ...running, endTime: 99 }] } });
    expect(finished.activeFastingId).toBeNull();
  });

  it('does not treat badges unlocked by synced data as just earned', () => {
    const next = appReducer(makeAppState(), {
      type: 'APPLY_REMOTE',
      payload: { gamification: { checkIns: ['2026-01-01', '2026-01-02', '2026-01-03', '2026-01-04', '2026-01-05', '2026-01-06', '2026-01-07'], seenAchievements: [] } },
    });
    expect(next.gamification.seenAchievements.length).toBeGreaterThan(0);
  });
});
