/**
 * Keeps the app's data in the Claude Artifact `db` capability, so it survives
 * a browser clearing its storage and follows the viewer from phone to
 * computer. The device's own storage stays the first stop: the app loads from
 * it at once and this engine reconciles with the store in the background.
 *
 * The store is a set of JSON documents with no transactions, a 256 KiB cap
 * per document and one write at a time per document. So the data is split
 * into named SLICES (food entries, weight entries, ...), each saved as one
 * document, or, when too big, as chunk documents plus a small index document
 * that is written LAST, tagged with a fresh `rev` that every chunk carries.
 * A reader that finds a chunk from another rev reads the slice as unfinished
 * and waits for the next snapshot.
 *
 * Per slice the engine remembers the rev and a hash of the value it last
 * agreed on with the store, and every saved rev lists its recent ancestors
 * (`lineage`). With no transactions, two devices can save at the same moment
 * and one write replaces the other; the lineage is how the loser finds out.
 * On every confirmed snapshot the engine compares:
 *  - same rev as last time: nothing new remotely; push if the device changed;
 *  - a new rev that descends from ours, device unchanged: take the remote value;
 *  - a new rev that does NOT descend from the one we saved (someone replaced
 *    our write without seeing it), or the device changed too, or it never
 *    synced: MERGE, never overwrite, then push the merged value.
 * Merging lists by id keeps every entry either side added; the price is that
 * an entry deleted on one device and untouched on the other comes back.
 */

export interface DocLike { id: string; exists: boolean; data(): Record<string, unknown> | undefined }
export interface QuerySnapLike { docs: DocLike[]; metadata: { fromCache: boolean } }
export interface DbError { code: string; message?: string }
export interface CollectionLike {
  doc(id: string): { set(data: Record<string, unknown>): Promise<void>; delete(): Promise<void> };
  onSnapshot(next: (snap: QuerySnapLike) => void, error?: (e: DbError) => void): () => void;
}

export interface SliceSpec {
  key: string;
  /** Nothing worth saving yet (an empty list, untouched defaults). An empty slice is never pushed first. */
  isEmpty(value: unknown): boolean;
  /** Both sides changed: one value that keeps what each added. `remoteNewer` breaks ties for values that cannot be unioned. */
  merge(local: unknown, remote: unknown, remoteNewer: boolean): unknown;
}

export type SyncState = 'idle' | 'connecting' | 'synced' | 'saving' | 'offline' | 'readonly' | 'full';
export interface SyncStatus { state: SyncState; lastSyncedAt: number | null }

/** What this device last agreed on with the store for one slice. `mine`: that rev is one this device saved. */
export interface SliceMeta { rev: string; hash: string; dirtyAt: number; mine: boolean; lineage: string[] }
export interface SyncMeta { slices: Record<string, SliceMeta> }

export interface SyncEngineOptions {
  collection: CollectionLike;
  slices: SliceSpec[];
  getValue(key: string): unknown;
  /** Put remote values into the app. Keys are slice keys. */
  apply(patch: Record<string, unknown>): void;
  loadMeta(): SyncMeta;
  saveMeta(meta: SyncMeta): void;
  onStatus?(status: SyncStatus): void;
  now?(): number;
  /** Wait after a local change before saving, so a burst of edits is one write. */
  debounceMs?: number;
  /** How long to wait for the store before saying it can't be reached. */
  connectTimeoutMs?: number;
  /** Pauses between retries of a failed write; a randomized wait is added. */
  retryDelaysMs?: number[];
}

const INLINE_MAX_BYTES = 180_000;
const CHUNK_MAX_BYTES = 180_000;
const LINEAGE_LENGTH = 20;

const metaId = (key: string) => `s_${key}`;
const chunkId = (key: string, i: number) => `s_${key}_${i}`;
const bytes = (s: string) => new TextEncoder().encode(s).length;

/** JSON with object keys in sorted order, so equal values hash equally whatever order the store returns keys in. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const parts: string[] = [];
  for (const k of Object.keys(obj).sort()) {
    if (obj[k] === undefined) continue;
    parts.push(`${JSON.stringify(k)}:${stableStringify(obj[k])}`);
  }
  return `{${parts.join(',')}}`;
}

/** 32-bit FNV-1a of the stable JSON, plus its length; for telling "changed" from "same", not for security. */
export function hashValue(value: unknown): string {
  const s = stableStringify(value);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${h.toString(16)}:${s.length}`;
}

/** Split a list into pieces that each serialize under the document cap. */
export function chunkList(items: unknown[], maxBytes = CHUNK_MAX_BYTES): unknown[][] {
  const chunks: unknown[][] = [];
  let current: unknown[] = [];
  let size = 0;
  for (const item of items) {
    const n = bytes(JSON.stringify(item)) + 1;
    if (n > maxBytes) throw { code: 'invalid_argument', message: 'one entry is too large to store' } satisfies DbError;
    if (size + n > maxBytes && current.length > 0) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push(item);
    size += n;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

type Remote = { rev: string; updatedAt: number; lineage: string[]; value: unknown } | 'incomplete' | null;

export function createSyncEngine(opts: SyncEngineOptions) {
  const now = opts.now ?? (() => Date.now());
  const debounceMs = opts.debounceMs ?? 1500;
  const connectTimeoutMs = opts.connectTimeoutMs ?? 10_000;
  const retryDelays = opts.retryDelaysMs ?? [2000, 5000, 15000];
  const specs = new Map(opts.slices.map((s) => [s.key, s]));

  let meta: SyncMeta = opts.loadMeta();
  let docs = new Map<string, DocLike>();
  let confirmed = false;
  let blocked: SyncState | null = null; // 'readonly' | 'full' | 'offline' after a terminal error
  let unreachable = false; // the store did not answer in time, or a save kept failing: show offline, keep the data here
  let stopped = false;
  let unsubscribe: (() => void) | null = null;
  let connectTimer: ReturnType<typeof setTimeout> | null = null;
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const chains = new Map<string, Promise<void>>();
  const inFlight = new Set<string>();
  const explicit = new Map<string, unknown>();
  let status: SyncStatus = { state: 'idle', lastSyncedAt: null };
  let idleWaiters: (() => void)[] = [];

  const setStatus = (state: SyncState, lastSyncedAt = status.lastSyncedAt) => {
    if (status.state === state && status.lastSyncedAt === lastSyncedAt) return;
    status = { state, lastSyncedAt };
    opts.onStatus?.(status);
  };
  const busy = () => timers.size > 0 || inFlight.size > 0;
  const refreshStatus = () => {
    if (stopped) return;
    if (blocked) setStatus(blocked);
    else if (unreachable) setStatus('offline');
    else if (!confirmed) setStatus('connecting');
    else if (busy()) setStatus('saving');
    else setStatus('synced', status.lastSyncedAt);
    if (!busy()) { idleWaiters.forEach((w) => w()); idleWaiters = []; }
  };
  const saveMeta = () => opts.saveMeta(meta);
  const setSliceMeta = (key: string, m: SliceMeta) => { meta = { slices: { ...meta.slices, [key]: m } }; saveMeta(); };

  function readSlice(key: string): Remote {
    const head = docs.get(metaId(key));
    const body = head?.exists ? head.data() : undefined;
    if (!body || typeof body.rev !== 'string') return null;
    const rev = body.rev;
    const updatedAt = typeof body.updatedAt === 'number' ? body.updatedAt : 0;
    const parts = typeof body.parts === 'number' ? body.parts : 0;
    const lineage = Array.isArray(body.lineage) ? (body.lineage as unknown[]).filter((r): r is string => typeof r === 'string') : [rev];
    if (parts === 0) return 'value' in body ? { rev, updatedAt, lineage, value: body.value } : 'incomplete';
    const items: unknown[] = [];
    for (let i = 0; i < parts; i++) {
      const chunk = docs.get(chunkId(key, i));
      const data = chunk?.exists ? chunk.data() : undefined;
      if (!data || data.rev !== rev || !Array.isArray(data.items)) return 'incomplete';
      items.push(...data.items);
    }
    return { rev, updatedAt, lineage, value: items };
  }

  /** Write a slice: chunks first, then the index document last; then remove chunks the new rev no longer uses. */
  async function writeSlice(key: string, value: unknown, parent: string[]): Promise<{ rev: string; lineage: string[] }> {
    const plain = JSON.parse(JSON.stringify(value ?? null)) as unknown; // plain JSON: drops undefined, detaches frozen objects
    const rev = crypto.randomUUID();
    const lineage = [rev, ...parent].slice(0, LINEAGE_LENGTH);
    const updatedAt = now();
    let parts = 0;
    if (bytes(JSON.stringify(plain)) <= INLINE_MAX_BYTES) {
      await opts.collection.doc(metaId(key)).set({ rev, updatedAt, lineage, parts: 0, value: plain });
    } else {
      if (!Array.isArray(plain)) throw { code: 'invalid_argument', message: `${key} is too large to store` } satisfies DbError;
      const chunks = chunkList(plain);
      for (let i = 0; i < chunks.length; i++) await opts.collection.doc(chunkId(key, i)).set({ rev, items: chunks[i] });
      parts = chunks.length;
      await opts.collection.doc(metaId(key)).set({ rev, updatedAt, lineage, parts });
    }
    for (const id of [...docs.keys()]) {
      const m = /^s_(.+)_(\d+)$/.exec(id);
      if (m && m[1] === key && Number(m[2]) >= parts) await opts.collection.doc(id).delete().catch(() => {});
    }
    return { rev, lineage };
  }

  async function push(key: string): Promise<void> {
    const spec = specs.get(key)!;
    let value = explicit.has(key) ? explicit.get(key) : opts.getValue(key);
    explicit.delete(key);
    const remote = readSlice(key);
    const known = meta.slices[key];
    // Nothing new to save (a change that only echoed what the store gave us, or was already saved)
    if (known && known.hash === hashValue(value) && (!remote || remote === 'incomplete' || remote.rev === known.rev)) return;
    let parent = known?.lineage ?? [];
    // Someone else saved since this device last looked: fold their entries in rather than overwrite them
    if (remote && remote !== 'incomplete' && known?.rev !== remote.rev) {
      const merged = spec.merge(value, remote.value, remote.updatedAt > (known?.dirtyAt ?? 0));
      if (hashValue(merged) !== hashValue(value)) opts.apply({ [key]: merged });
      value = merged;
      parent = remote.lineage; // what we write now builds on theirs
    }
    const written = await writeSlice(key, value, parent);
    setSliceMeta(key, { rev: written.rev, hash: hashValue(value), dirtyAt: 0, mine: true, lineage: written.lineage });
    status = { ...status, lastSyncedAt: now() };
  }

  function runPush(key: string, attempt = 0): void {
    if (stopped || blocked === 'readonly' || blocked === 'full') return;
    const previous = chains.get(key) ?? Promise.resolve();
    inFlight.add(key);
    refreshStatus();
    const next = previous.then(() => push(key)).then(
      () => { inFlight.delete(key); unreachable = false; refreshStatus(); },
      (e: DbError) => {
        inFlight.delete(key);
        const code = e?.code;
        if (code === 'invalid_argument') blocked = 'readonly'; // this viewer cannot write (view-only), or the data can't be stored
        else if (code === 'quota_exceeded') blocked = 'full';
        else if (code === 'revoked') blocked = 'offline';
        else if (attempt < retryDelays.length) {
          const wait = retryDelays[attempt] + Math.random() * 500;
          timers.set(key, setTimeout(() => { timers.delete(key); runPush(key, attempt + 1); }, wait));
        } else unreachable = true; // still changed on this device: the next change or snapshot tries again
        refreshStatus();
      }
    );
    chains.set(key, next);
  }

  function schedulePush(key: string, delay = debounceMs): void {
    if (stopped || blocked === 'readonly' || blocked === 'full') return;
    const t = timers.get(key);
    if (t) clearTimeout(t);
    timers.set(key, setTimeout(() => { timers.delete(key); runPush(key); }, delay));
    refreshStatus();
  }

  function reconcile(): void {
    const patch: Record<string, unknown> = {};
    for (const [key, spec] of specs) {
      if (timers.has(key) || inFlight.has(key)) continue; // a save is already on its way; it settles this slice
      const remote = readSlice(key);
      if (remote === 'incomplete') continue; // chunks still arriving; the next snapshot completes it
      const local = opts.getValue(key);
      const localHash = hashValue(local);
      const known = meta.slices[key];
      if (!remote) {
        if (!spec.isEmpty(local)) schedulePush(key, 0);
        continue;
      }
      if (known && known.rev === remote.rev) {
        if (known.hash !== localHash) schedulePush(key);
        continue;
      }
      const localChanged = known ? known.hash !== localHash : !spec.isEmpty(local);
      // Our own save that someone else's write replaced without having seen it: our value is not in theirs
      const replacedOurs = !!known && known.mine && !remote.lineage.includes(known.rev);
      if (!localChanged && !replacedOurs) {
        patch[key] = remote.value;
        setSliceMeta(key, { rev: remote.rev, hash: hashValue(remote.value), dirtyAt: 0, mine: false, lineage: remote.lineage });
        continue;
      }
      const merged = spec.merge(local, remote.value, remote.updatedAt > (known?.dirtyAt ?? 0));
      patch[key] = merged;
      const same = hashValue(merged) === hashValue(remote.value);
      setSliceMeta(key, {
        rev: remote.rev, hash: same ? hashValue(merged) : hashValue(remote.value), dirtyAt: same ? 0 : now(), mine: false, lineage: remote.lineage,
      });
      if (!same) {
        explicit.set(key, merged);
        schedulePush(key, 0);
      }
    }
    if (Object.keys(patch).length > 0) opts.apply(patch);
    status = { ...status, lastSyncedAt: now() };
    refreshStatus();
  }

  function onSnapshot(snap: QuerySnapLike): void {
    docs = new Map(snap.docs.map((d) => [d.id, d]));
    if (!snap.metadata.fromCache) {
      confirmed = true;
      unreachable = false;
      if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; }
      if (blocked === 'offline') blocked = null;
    }
    if (confirmed) reconcile();
    else refreshStatus();
  }

  return {
    start(): void {
      if (unsubscribe || stopped) return;
      setStatus('connecting');
      connectTimer = setTimeout(() => {
        if (confirmed) return;
        unreachable = true;
        refreshStatus();
      }, connectTimeoutMs);
      unsubscribe = opts.collection.onSnapshot(onSnapshot, (e) => {
        blocked = e?.code === 'invalid_argument' ? 'readonly' : 'offline';
        refreshStatus();
      });
    },
    /** The app changed this slice. Ignored when it only echoes what the store just gave us. */
    notifyLocalChange(key: string): void {
      const spec = specs.get(key);
      if (!spec || !confirmed || stopped) return;
      const local = opts.getValue(key);
      const known = meta.slices[key];
      if (known ? known.hash === hashValue(local) : spec.isEmpty(local)) return;
      explicit.delete(key);
      if (known && known.dirtyAt === 0) setSliceMeta(key, { ...known, dirtyAt: now() });
      schedulePush(key);
    },
    stop(): void {
      stopped = true;
      unsubscribe?.();
      if (connectTimer) clearTimeout(connectTimer);
      timers.forEach((t) => clearTimeout(t));
      timers.clear();
    },
    /** Resolves once nothing is waiting to be saved (tests, and "save before leaving"). */
    idle(): Promise<void> {
      if (!busy()) return Promise.resolve();
      return new Promise((resolve) => { idleWaiters.push(resolve); });
    },
    getStatus: (): SyncStatus => status,
  };
}

export type SyncEngine = ReturnType<typeof createSyncEngine>;
