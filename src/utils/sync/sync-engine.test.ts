import { describe, it, expect } from 'vitest';
import {
  createSyncEngine, chunkList, hashValue, stableStringify,
  type CollectionLike, type DbError, type QuerySnapLike, type SyncEngine, type SyncMeta, type SyncStatus,
} from './sync-engine';
import { SLICE_SPECS, mergeById, readSlice, toStatePatch } from './sync-slices';
import { DEFAULT_GOALS } from '../../constants/goals';
import { DEFAULT_MED_REMINDERS } from '../../constants/med-reminders';

const sleep = (ms = 15) => new Promise((r) => setTimeout(r, ms));

/** An in-memory stand-in for the artifact `db` collection, shared by every "device". */
class FakeStore {
  docs = new Map<string, Record<string, unknown>>();
  subs = new Set<() => void>();
  writes: string[] = [];
  failNext: DbError[] = [];
  maxDocBytes = 0;
  collection(opts: { cacheFirst?: boolean } = {}): CollectionLike {
    return {
      doc: (id) => ({
        set: async (data) => {
          const fail = this.failNext.shift();
          if (fail) throw fail;
          const size = new TextEncoder().encode(JSON.stringify(data)).length;
          if (size > 262144) throw { code: 'invalid_argument', message: 'document too large' };
          this.maxDocBytes = Math.max(this.maxDocBytes, size);
          this.writes.push(id);
          this.docs.set(id, JSON.parse(JSON.stringify(data)));
          this.notify();
        },
        delete: async () => { this.writes.push(`-${id}`); this.docs.delete(id); this.notify(); },
      }),
      onSnapshot: (next) => {
        const send = (fromCache: boolean) => next(this.snapshot(fromCache));
        const fire = () => setTimeout(() => send(false), 0);
        this.subs.add(fire);
        if (opts.cacheFirst) setTimeout(() => send(true), 0);
        setTimeout(() => send(false), opts.cacheFirst ? 30 : 0);
        return () => { this.subs.delete(fire); };
      },
    };
  }
  snapshot(fromCache: boolean): QuerySnapLike {
    return {
      metadata: { fromCache },
      docs: [...this.docs.entries()].map(([id, body]) => ({ id, exists: true, data: () => body })),
    };
  }
  notify() { this.subs.forEach((f) => f()); }
}

interface Device { values: Record<string, unknown>; engine: SyncEngine; meta: { current: SyncMeta }; statuses: SyncStatus[]; applied: Record<string, unknown>[] }

function emptyValues(): Record<string, unknown> {
  return {
    foodEntries: [], fastingSessions: [], weightEntries: [], exerciseEntries: [], bloodPressureEntries: [],
    workoutSessions: [], workoutTemplates: [], medications: [], medicationLogs: [],
    gamification: { checkIns: [], seenAchievements: [] },
    settings: { goals: DEFAULT_GOALS, weightGoal: null, userProfile: null, trainingGoal: null, fastingFactors: {}, medReminders: DEFAULT_MED_REMINDERS },
  };
}

function device(store: FakeStore, values: Record<string, unknown> = emptyValues(), opts: { cacheFirst?: boolean; meta?: SyncMeta; retry?: number[] } = {}): Device {
  const meta = { current: opts.meta ?? { slices: {} } };
  const statuses: SyncStatus[] = [];
  const applied: Record<string, unknown>[] = [];
  const engine = createSyncEngine({
    collection: store.collection({ cacheFirst: opts.cacheFirst }),
    slices: SLICE_SPECS,
    getValue: (k) => values[k],
    apply: (patch) => { applied.push(patch); Object.assign(values, patch); },
    loadMeta: () => meta.current,
    saveMeta: (m) => { meta.current = m; },
    onStatus: (s) => statuses.push(s),
    debounceMs: 0,
    connectTimeoutMs: 60,
    retryDelaysMs: opts.retry ?? [1, 1],
  });
  return { values, engine, meta, statuses, applied };
}

const settle = async (...devices: Device[]) => {
  for (let i = 0; i < 4; i++) {
    await sleep();
    await Promise.all(devices.map((d) => d.engine.idle()));
  }
};

const food = (id: string, name = id) => ({ id, name, calories: 100, protein: 1, carbs: 1, fat: 1, mealType: 'lunch', date: '2026-01-01', createdAt: 1 });

describe('first sync', () => {
  it('saves what this device has, and leaves empty slices and untouched settings out', async () => {
    const store = new FakeStore();
    const a = device(store, { ...emptyValues(), foodEntries: [food('f1')] });
    a.engine.start();
    await settle(a);
    expect([...store.docs.keys()]).toEqual(['s_foodEntries']);
    expect(store.docs.get('s_foodEntries')).toMatchObject({ parts: 0, value: [{ id: 'f1' }] });
    expect(a.engine.getStatus().state).toBe('synced');
  });

  it('gives a fresh device everything another one saved, without writing anything back', async () => {
    const store = new FakeStore();
    const a = device(store, { ...emptyValues(), foodEntries: [food('f1')], weightEntries: [{ id: 'w1', weight: 70, unit: 'kg', date: '2026-01-01', createdAt: 1 }] });
    a.engine.start();
    await settle(a);
    store.writes.length = 0;

    const b = device(store); // e.g. the browser's storage was cleared
    b.engine.start();
    await settle(a, b);
    expect(b.values.foodEntries).toEqual([food('f1')]);
    expect((b.values.weightEntries as unknown[]).length).toBe(1);
    expect(store.writes).toEqual([]);
    expect(b.engine.getStatus().state).toBe('synced');
  });

  it('does not decide anything from a copy the store has not confirmed', async () => {
    const store = new FakeStore();
    store.docs.set('s_foodEntries', { rev: 'r1', updatedAt: 1, parts: 0, value: [food('remote')] });
    const a = device(store, { ...emptyValues(), foodEntries: [food('local')] }, { cacheFirst: true });
    a.engine.start();
    await sleep(2); // only the cached snapshot has arrived
    expect(a.applied).toEqual([]);
    expect(store.writes).toEqual([]);
    await settle(a);
    expect((a.values.foodEntries as { id: string }[]).map((e) => e.id).sort()).toEqual(['local', 'remote']);
  });

  it('keeps real settings when a fresh device with default settings joins', async () => {
    const store = new FakeStore();
    const goals = { ...DEFAULT_GOALS, calories: 1800 };
    const a = device(store, { ...emptyValues(), settings: { ...(emptyValues().settings as object), goals } });
    a.engine.start();
    await settle(a);
    const b = device(store);
    b.engine.start();
    await settle(a, b);
    expect(toStatePatch({ settings: b.values.settings }).goals).toEqual(goals);
  });
});

describe('merging', () => {
  it('keeps what two devices each added while apart, and both end up with all of it', async () => {
    const store = new FakeStore();
    const a = device(store, { ...emptyValues(), foodEntries: [food('shared')] });
    a.engine.start();
    await settle(a);
    const b = device(store);
    b.engine.start();
    await settle(a, b);
    expect(b.values.foodEntries).toEqual([food('shared')]);

    // A new entry on each, close together
    a.values.foodEntries = [...(a.values.foodEntries as object[]), food('from-a')];
    b.values.foodEntries = [...(b.values.foodEntries as object[]), food('from-b')];
    a.engine.notifyLocalChange('foodEntries');
    b.engine.notifyLocalChange('foodEntries');
    await settle(a, b);
    await settle(a, b);
    const ids = (d: Device) => (d.values.foodEntries as { id: string }[]).map((e) => e.id).sort();
    expect(ids(a)).toEqual(['from-a', 'from-b', 'shared']);
    expect(ids(b)).toEqual(['from-a', 'from-b', 'shared']);
  });

  it('merges a device whose storage still has data into a store that already has other data', async () => {
    const store = new FakeStore();
    store.docs.set('s_foodEntries', { rev: 'r1', updatedAt: 1, parts: 0, value: [food('remote')] });
    const a = device(store, { ...emptyValues(), foodEntries: [food('local-only')] }); // never synced: no meta
    a.engine.start();
    await settle(a);
    expect((a.values.foodEntries as { id: string }[]).map((e) => e.id).sort()).toEqual(['local-only', 'remote']);
    expect((store.docs.get('s_foodEntries')!.value as { id: string }[]).length).toBe(2);
  });

  it('mergeById keeps both sides and lets the remote win a clash', () => {
    const merged = mergeById([{ id: 'a', v: 1 }, { id: 'b', v: 1 }], [{ id: 'b', v: 2 }, { id: 'c', v: 2 }]);
    expect(merged).toEqual([{ id: 'b', v: 2 }, { id: 'c', v: 2 }, { id: 'a', v: 1 }]);
  });

  it('lets a device that was offline and changed nothing take another device\'s deletion, instead of bringing the entry back', async () => {
    const store = new FakeStore();
    const a = device(store, { ...emptyValues(), foodEntries: [food('f1'), food('f2')] });
    a.engine.start();
    await settle(a);
    const b = device(store);
    b.engine.start();
    await settle(a, b);
    expect((b.values.foodEntries as unknown[]).length).toBe(2);
    b.engine.stop(); // b goes offline

    a.values.foodEntries = [food('f1')];
    a.engine.notifyLocalChange('foodEntries');
    await settle(a);

    const b2 = device(store, b.values, { meta: b.meta.current }); // b comes back with what it had
    b2.engine.start();
    await settle(a, b2);
    expect((b2.values.foodEntries as { id: string }[]).map((e) => e.id)).toEqual(['f1']);
  });

  it('unions badges and check-ins', async () => {
    const store = new FakeStore();
    const a = device(store, { ...emptyValues(), gamification: { checkIns: ['2026-01-01'], seenAchievements: ['x'] } });
    a.engine.start();
    await settle(a);
    const b = device(store, { ...emptyValues(), gamification: { checkIns: ['2026-01-02'], seenAchievements: ['y'] } });
    b.engine.start();
    await settle(a, b);
    expect(b.values.gamification).toEqual({ checkIns: ['2026-01-01', '2026-01-02'], seenAchievements: ['y', 'x'] });
  });
});

describe('saving changes', () => {
  it('writes once for a burst of edits, and ignores a "change" that is only what the store gave us', async () => {
    const store = new FakeStore();
    const a = device(store, { ...emptyValues(), foodEntries: [food('f1')] });
    a.engine.start();
    await settle(a);
    store.writes.length = 0;

    a.engine.notifyLocalChange('foodEntries'); // nothing changed
    await settle(a);
    expect(store.writes).toEqual([]);

    a.values.foodEntries = [food('f1'), food('f2')];
    a.engine.notifyLocalChange('foodEntries');
    a.values.foodEntries = [food('f1'), food('f2'), food('f3')];
    a.engine.notifyLocalChange('foodEntries');
    await settle(a);
    expect(store.writes).toEqual(['s_foodEntries']);
    expect((store.docs.get('s_foodEntries')!.value as unknown[]).length).toBe(3);
  });

  it('sends a delete to the store like any other change', async () => {
    const store = new FakeStore();
    const a = device(store, { ...emptyValues(), foodEntries: [food('f1'), food('f2')] });
    a.engine.start();
    await settle(a);
    a.values.foodEntries = [food('f1')];
    a.engine.notifyLocalChange('foodEntries');
    await settle(a);
    expect((store.docs.get('s_foodEntries')!.value as unknown[]).length).toBe(1);
  });
});

describe('big slices', () => {
  const bigList = (n: number) => Array.from({ length: n }, (_, i) => food(`id-${i}`, 'ข้าวผัดกะเพราไก่ไข่ดาว '.repeat(8)));

  it('splits a slice that would not fit one document, keeps every document under the cap, and reads it back whole', async () => {
    const store = new FakeStore();
    const items = bigList(2500);
    const a = device(store, { ...emptyValues(), foodEntries: items });
    a.engine.start();
    await settle(a);
    const chunks = [...store.docs.keys()].filter((k) => k.startsWith('s_foodEntries_'));
    expect(chunks.length).toBeGreaterThan(1);
    expect(store.docs.get('s_foodEntries')).toMatchObject({ parts: chunks.length });
    expect(store.maxDocBytes).toBeLessThan(262144);

    const b = device(store);
    b.engine.start();
    await settle(a, b);
    expect((b.values.foodEntries as unknown[]).length).toBe(2500);
    expect(b.values.foodEntries).toEqual(items);
  });

  it('removes chunks it no longer needs when the list shrinks', async () => {
    const store = new FakeStore();
    const a = device(store, { ...emptyValues(), foodEntries: bigList(2500) });
    a.engine.start();
    await settle(a);
    a.values.foodEntries = bigList(5);
    a.engine.notifyLocalChange('foodEntries');
    await settle(a);
    expect([...store.docs.keys()].filter((k) => k.startsWith('s_foodEntries_'))).toEqual([]);
    expect(store.docs.get('s_foodEntries')).toMatchObject({ parts: 0 });
  });

  it('waits for a slice whose chunks have not all arrived, instead of applying half of it', async () => {
    const store = new FakeStore();
    store.docs.set('s_foodEntries', { rev: 'new', updatedAt: 1, parts: 2 });
    store.docs.set('s_foodEntries_0', { rev: 'new', items: [food('a')] });
    store.docs.set('s_foodEntries_1', { rev: 'OLD', items: [food('stale')] }); // not yet replaced by the new rev
    const a = device(store);
    a.engine.start();
    await settle(a);
    expect(a.values.foodEntries).toEqual([]);
    store.docs.set('s_foodEntries_1', { rev: 'new', items: [food('b')] });
    store.notify();
    await settle(a);
    expect((a.values.foodEntries as { id: string }[]).map((e) => e.id)).toEqual(['a', 'b']);
  });

  it('chunkList respects the byte cap for multi-byte text', () => {
    const chunks = chunkList(bigList(400), 20_000);
    for (const c of chunks) expect(new TextEncoder().encode(JSON.stringify(c)).length).toBeLessThanOrEqual(20_000 + 2);
    expect(chunks.flat().length).toBe(400);
    expect(() => chunkList([{ big: 'x'.repeat(30_000) }], 20_000)).toThrow();
  });
});

describe('when the store says no', () => {
  it('stops trying and says read-only when this viewer cannot write', async () => {
    const store = new FakeStore();
    store.failNext.push({ code: 'invalid_argument' });
    const a = device(store, { ...emptyValues(), foodEntries: [food('f1')] });
    a.engine.start();
    await settle(a);
    expect(a.engine.getStatus().state).toBe('readonly');
    a.values.foodEntries = [food('f1'), food('f2')];
    a.engine.notifyLocalChange('foodEntries');
    await settle(a);
    expect(store.writes).toEqual([]);
  });

  it('says the store is full on quota_exceeded', async () => {
    const store = new FakeStore();
    store.failNext.push({ code: 'quota_exceeded' });
    const a = device(store, { ...emptyValues(), foodEntries: [food('f1')] });
    a.engine.start();
    await settle(a);
    expect(a.engine.getStatus().state).toBe('full');
  });

  it('retries a transient failure and then succeeds', async () => {
    const store = new FakeStore();
    store.failNext.push({ code: 'unavailable' });
    const a = device(store, { ...emptyValues(), foodEntries: [food('f1')] });
    a.engine.start();
    await sleep(60);
    await settle(a);
    expect(store.docs.has('s_foodEntries')).toBe(true);
    expect(a.engine.getStatus().state).toBe('synced');
  });

  it('shows offline when the store never answers, and keeps the data on the device', async () => {
    const never: CollectionLike = { doc: () => ({ set: async () => {}, delete: async () => {} }), onSnapshot: () => () => {} };
    const values = { ...emptyValues(), foodEntries: [food('f1')] };
    const engine = createSyncEngine({
      collection: never, slices: SLICE_SPECS, getValue: (k) => values[k as keyof typeof values], apply: () => {},
      loadMeta: () => ({ slices: {} }), saveMeta: () => {}, connectTimeoutMs: 20,
    });
    engine.start();
    expect(engine.getStatus().state).toBe('connecting');
    await sleep(50);
    expect(engine.getStatus().state).toBe('offline');
    expect(values.foodEntries).toEqual([food('f1')]);
  });
});

describe('helpers', () => {
  it('hashes the same for the same data in any key order, and differently for different data', () => {
    expect(hashValue({ a: 1, b: [1, 2] })).toBe(hashValue({ b: [1, 2], a: 1 }));
    expect(hashValue({ a: 1 })).not.toBe(hashValue({ a: 2 }));
    expect(stableStringify({ b: undefined, a: 1 })).toBe('{"a":1}');
  });

  it('reads and writes the settings slice as separate app fields', () => {
    const state = { goals: DEFAULT_GOALS, weightGoal: null, userProfile: null, trainingGoal: null, fastingFactors: {}, medReminders: DEFAULT_MED_REMINDERS, theme: 'dark', appMode: 'adult' };
    const slice = readSlice(state as never, 'settings') as Record<string, unknown>;
    expect(Object.keys(slice).sort()).toEqual(['fastingFactors', 'goals', 'medReminders', 'trainingGoal', 'userProfile', 'weightGoal']);
    expect(slice).not.toHaveProperty('theme'); // per device
    expect(slice).not.toHaveProperty('appMode');
    expect(toStatePatch({ settings: { goals: { ...DEFAULT_GOALS, calories: 1500 }, weightGoal: null } })).toEqual({ goals: { ...DEFAULT_GOALS, calories: 1500 }, weightGoal: null });
  });
});
