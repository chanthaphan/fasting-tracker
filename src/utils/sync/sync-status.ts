import type { SyncStatus } from './sync-engine';
import { IS_ARTIFACT } from '../artifact';

/** What the settings menus show about cloud saving; 'off' outside the Claude Artifact build, 'unavailable' where the store can't be used. */
export type CloudState = SyncStatus['state'] | 'off' | 'unavailable';
export interface CloudStatus { state: CloudState; lastSyncedAt: number | null }

let current: CloudStatus = { state: IS_ARTIFACT ? 'connecting' : 'off', lastSyncedAt: null };
const listeners = new Set<() => void>();

export function setCloudStatus(next: CloudStatus): void {
  if (current.state === next.state && current.lastSyncedAt === next.lastSyncedAt) return;
  current = next;
  listeners.forEach((l) => l());
}
export const getCloudStatus = (): CloudStatus => current;
export const subscribeCloudStatus = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
