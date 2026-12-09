import { Cloud, CloudOff, Loader2 } from 'lucide-react';
import { IS_ARTIFACT } from '../../utils/artifact';
import { useCloudStatus } from '../../hooks/use-remote-sync';
import { useT } from '../../i18n';
import type { MessageKey } from '../../i18n/messages';
import type { CloudState } from '../../utils/sync/sync-status';

const TEXT: Record<Exclude<CloudState, 'off' | 'idle'>, MessageKey> = {
  connecting: 'cloud.connecting',
  synced: 'cloud.synced',
  saving: 'cloud.saving',
  offline: 'cloud.offline',
  readonly: 'cloud.readonly',
  full: 'cloud.full',
  unavailable: 'cloud.unavailable',
};

/** Where this device's data is kept, for the settings menus: shown only in the Claude Artifact build. */
export function CloudStatus() {
  const { state, lastSyncedAt } = useCloudStatus();
  const { t, fmtDate } = useT();
  if (!IS_ARTIFACT || state === 'off' || state === 'idle') return null;
  const ok = state === 'synced' || state === 'saving' || state === 'connecting';
  const Icon = state === 'saving' || state === 'connecting' ? Loader2 : ok ? Cloud : CloudOff;
  return (
    <div>
      <p className="text-xs font-semibold text-gray-400 mb-2">{t('cloud.title')}</p>
      <p role="status" className={`flex items-start gap-1.5 text-xs ${ok ? 'text-gray-600 dark:text-gray-300' : 'text-amber-600 dark:text-amber-400'}`}>
        <Icon size={14} className={`shrink-0 mt-px ${state === 'saving' || state === 'connecting' ? 'animate-spin' : ''}`} />
        <span>
          {t(TEXT[state])}
          {state === 'synced' && lastSyncedAt ? ` · ${fmtDate(lastSyncedAt, 'time')}` : ''}
        </span>
      </p>
    </div>
  );
}
