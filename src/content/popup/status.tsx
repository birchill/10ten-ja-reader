import type { MajorDataSeries } from '@birchill/jpdict-idb';

import type { CopyType } from '../../common/copy-keys';
import {
  CopyKanjiKeyStrings,
  CopyKeys,
  CopyNextKeyStrings,
} from '../../common/copy-keys';
import { type TranslateFunctionType, useLocale } from '../../common/i18n';

import type { CopyState } from './copy-state';

type VisibleCopyState = Exclude<CopyState, { kind: 'inactive' }>;

export function showCopyDetails(
  copyState: CopyState
): copyState is VisibleCopyState {
  // In interactive mode, we only use the status bar to show the finished and
  // error states.
  return (
    copyState.kind !== 'inactive' &&
    (copyState.mode === 'keyboard' || copyState.kind !== 'active')
  );
}

export function CopyDetails({
  copyNextKey,
  copyState,
  series,
}: {
  copyNextKey: string;
  copyState: VisibleCopyState;
  series: MajorDataSeries;
}) {
  const { t, langTag } = useLocale();
  const copyKeys = [
    ...CopyKeys.map(({ key, type, popupString }) => ({
      key,
      popupString:
        type === 'word' && series === 'kanji'
          ? CopyKanjiKeyStrings.popupString
          : popupString,
    })),
    { key: copyNextKey, popupString: CopyNextKeyStrings.popupString },
  ];

  return (
    <div class="status-bar tp:stacked" lang={langTag}>
      {copyState.mode === 'keyboard' && (
        <div class="keys">
          {t('content_copy_keys_label') + ' '}
          {copyKeys.map(({ key, popupString }) => (
            <>
              <kbd>{key}</kbd>
              {' = ' + t(popupString)}
              {key !== copyNextKey && ', '}
            </>
          ))}
        </div>
      )}
      {copyState.kind === 'finished' && (
        <div class="status">{getCopiedString(t, copyState.type)}</div>
      )}
      {copyState.kind === 'error' && (
        <div class="status">{t('content_copy_error')}</div>
      )}
    </div>
  );
}

function getCopiedString(t: TranslateFunctionType, target: CopyType): string {
  switch (target) {
    case 'entry':
      return t('content_copied_entry');

    case 'tab':
      return t('content_copied_fields');

    case 'word':
      return t('content_copied_word');
  }
}

export function UpdatingStatus() {
  const { t, langTag } = useLocale();

  return (
    <div class="status-bar -subdued" lang={langTag}>
      <div class="status">
        <svg class="spinner" viewBox="0 0 16 16" role="presentation">
          <path d="M8.54,2.11l.66-.65A.78.78,0,0,0,9.2.38a.76.76,0,0,0-1.08,0L6.19,2.31A.81.81,0,0,0,6,2.55a.8.8,0,0,0-.06.3A.72.72,0,0,0,6,3.14a.74.74,0,0,0,.17.25L8.12,5.32a.73.73,0,0,0,.54.22.76.76,0,0,0,.54-.22.78.78,0,0,0,0-1.08l-.58-.58A4.38,4.38,0,1,1,3.68,8.82a.76.76,0,0,0-1.5.28,5.92,5.92,0,1,0,6.36-7Z" />
          <circle cx="2.673" cy="6.71" r="0.965" />
        </svg>
        {t('content_database_updating')}
      </div>
    </div>
  );
}
