import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useAppState } from '../context/use-app-state';
import { IS_ARTIFACT } from '../utils/artifact';
import { createSyncEngine, type CollectionLike, type SyncEngine, type SyncMeta } from '../utils/sync/sync-engine';
import { SLICE_SPECS, readSlice, toStatePatch, SETTINGS_FIELDS, LIST_SLICES } from '../utils/sync/sync-slices';
import { getCloudStatus, setCloudStatus, subscribeCloudStatus } from '../utils/sync/sync-status';
import type { AppState } from '../types';

const META_KEY = 'ft_sync_meta';

function loadMeta(): SyncMeta {
  try {
    const raw = localStorage.getItem(META_KEY);
    const parsed = raw ? (JSON.parse(raw) as SyncMeta) : null;
    if (parsed && typeof parsed === 'object' && parsed.slices && typeof parsed.slices === 'object') return parsed;
  } catch {
    // unreadable: start as a device that has never synced, which merges rather than overwrites
  }
  return { slices: {} };
}

function saveMeta(meta: SyncMeta): void {
  try {
    localStorage.setItem(META_KEY, JSON.stringify(meta));
  } catch {
    // best effort: without it the next start merges again, which is safe
  }
}

interface ClaudeRuntime {
  use?: (name: string) => Promise<unknown>;
}
interface UserCapability {
  id?: () => Promise<string | null>;
  can?: (name: string) => Promise<boolean | null>;
}
interface DbCapability {
  collection(path: string): CollectionLike;
}

/** The app-state values behind each slice, to tell which slice an edit touched. */
function sliceRefs(state: AppState): Record<string, unknown[]> {
  const refs: Record<string, unknown[]> = { gamification: [state.gamification], settings: SETTINGS_FIELDS.map((f) => state[f]) };
  for (const key of LIST_SLICES) refs[key] = [state[key]];
  return refs;
}

/**
 * In the Claude Artifact build, keeps the viewer's data in the artifact's
 * private per-viewer store (see utils/sync/sync-engine). Renders nothing.
 */
export function useRemoteSync(): void {
  const { state, dispatch } = useAppState();
  const stateRef = useRef(state);
  const engineRef = useRef<SyncEngine | null>(null);
  const previous = useRef<Record<string, unknown[]>>({});

  // First among the effects, so the others read this render's state
  useEffect(() => {
    stateRef.current = state;
  });

  useEffect(() => {
    if (!IS_ARTIFACT || !state.hydrated) return;
    let cancelled = false;
    let engine: SyncEngine | null = null;
    (async () => {
      const claude = (window as unknown as { claude?: ClaudeRuntime }).claude;
      try {
        const [db, user] = (await Promise.all([claude?.use?.('db'), claude?.use?.('user')])) as [DbCapability | null, UserCapability | null];
        const id = (await user?.id?.()) ?? null;
        if (cancelled) return;
        if (!db || !id) {
          setCloudStatus({ state: 'unavailable', lastSyncedAt: null });
          return;
        }
        if ((await user?.can?.('data.write')) === false) {
          setCloudStatus({ state: 'readonly', lastSyncedAt: null });
          return;
        }
        if (cancelled) return;
        previous.current = sliceRefs(stateRef.current);
        engine = createSyncEngine({
          collection: db.collection(`data/users/${id}`),
          slices: SLICE_SPECS,
          getValue: (key) => readSlice(stateRef.current, key),
          apply: (patch) => dispatch({ type: 'APPLY_REMOTE', payload: toStatePatch(patch) }),
          loadMeta,
          saveMeta,
          onStatus: (s) => setCloudStatus({ state: s.state, lastSyncedAt: s.lastSyncedAt }),
        });
        engineRef.current = engine;
        engine.start();
      } catch {
        if (!cancelled) setCloudStatus({ state: 'unavailable', lastSyncedAt: null });
      }
    })();
    return () => {
      cancelled = true;
      engine?.stop();
      engineRef.current = null;
    };
  }, [state.hydrated, dispatch]);

  // Tell the engine which slices an edit touched
  useEffect(() => {
    const engine = engineRef.current;
    if (!engine) return;
    const next = sliceRefs(state);
    for (const [key, refs] of Object.entries(next)) {
      const before = previous.current[key];
      if (!before || refs.some((r, i) => r !== before[i])) engine.notifyLocalChange(key);
    }
    previous.current = next;
  }, [state]);
}

export function useCloudStatus() {
  return useSyncExternalStore(subscribeCloudStatus, getCloudStatus);
}
