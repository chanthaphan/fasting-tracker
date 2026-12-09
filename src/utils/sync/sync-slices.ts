import type { AppState, GamificationData } from '../../types';
import { DEFAULT_GOALS } from '../../constants/goals';
import { DEFAULT_MED_REMINDERS } from '../../constants/med-reminders';
import { hashValue, type SliceSpec } from './sync-engine';

/**
 * What is kept in the store. Left out on purpose: the theme, the app mode and
 * AI settings (per device); the active fast and workout ids (worked out from
 * the lists); and AI chat history and cached AI answers (regenerable).
 */
export const LIST_SLICES = [
  'foodEntries',
  'fastingSessions',
  'weightEntries',
  'exerciseEntries',
  'bloodPressureEntries',
  'workoutSessions',
  'workoutTemplates',
  'medications',
  'medicationLogs',
] as const;
export type ListSlice = (typeof LIST_SLICES)[number];

export type SettingsSlice = Pick<AppState, 'goals' | 'weightGoal' | 'userProfile' | 'trainingGoal' | 'fastingFactors' | 'medReminders'>;
export const SETTINGS_FIELDS = ['goals', 'weightGoal', 'userProfile', 'trainingGoal', 'fastingFactors', 'medReminders'] as const;

/** Union by id; the remote copy wins when both sides have the same id. Order: remote's, then entries only here. */
export function mergeById<T extends { id: string }>(local: T[], remote: T[]): T[] {
  const byId = new Map<string, T>();
  for (const item of remote) byId.set(item.id, item);
  for (const item of local) if (!byId.has(item.id)) byId.set(item.id, item);
  return [...byId.values()];
}

function mergeGamification(local: GamificationData, remote: GamificationData): GamificationData {
  return {
    checkIns: [...new Set([...local.checkIns, ...remote.checkIns])].sort(),
    seenAchievements: [...new Set([...local.seenAchievements, ...remote.seenAchievements])],
  };
}

const isList = (v: unknown): v is { id: string }[] => Array.isArray(v);

const listSpec = (key: ListSlice): SliceSpec => ({
  key,
  isEmpty: (v) => !isList(v) || v.length === 0,
  merge: (local, remote) => mergeById(isList(local) ? local : [], isList(remote) ? remote : []),
});

const SETTINGS_DEFAULT_HASH = hashValue({
  goals: DEFAULT_GOALS,
  weightGoal: null,
  userProfile: null,
  trainingGoal: null,
  fastingFactors: {},
  medReminders: DEFAULT_MED_REMINDERS,
});

export const SLICE_SPECS: SliceSpec[] = [
  ...LIST_SLICES.map(listSpec),
  {
    key: 'gamification',
    isEmpty: (v) => {
      const g = v as GamificationData | null;
      return !g || (g.checkIns.length === 0 && g.seenAchievements.length === 0);
    },
    merge: (local, remote) => mergeGamification(local as GamificationData, remote as GamificationData),
  },
  {
    key: 'settings',
    // Untouched settings are never saved over someone's real ones
    isEmpty: (v) => hashValue(v) === SETTINGS_DEFAULT_HASH,
    merge: (local, remote, remoteNewer) =>
      remoteNewer ? { ...(local as object), ...(remote as object) } : { ...(remote as object), ...(local as object) },
  },
];

/** The value of one slice, read from the app state. */
export function readSlice(state: AppState, key: string): unknown {
  if (key === 'gamification') return state.gamification;
  if (key === 'settings') {
    return Object.fromEntries(SETTINGS_FIELDS.map((f) => [f, state[f]]));
  }
  return state[key as ListSlice];
}

/** Turn slice values from the store into a patch of app state fields. */
export function toStatePatch(values: Record<string, unknown>): Partial<AppState> {
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(values)) {
    if (key === 'settings') {
      const s = value as Partial<SettingsSlice>;
      for (const f of SETTINGS_FIELDS) {
        if (f in s) patch[f] = s[f] ?? (f === 'fastingFactors' ? {} : f === 'goals' ? DEFAULT_GOALS : f === 'medReminders' ? DEFAULT_MED_REMINDERS : null);
      }
    } else patch[key] = value;
  }
  return patch as Partial<AppState>;
}
