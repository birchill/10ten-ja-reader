import type { MajorDataSeries } from '@birchill/jpdict-idb';

import { useLocale } from '../../common/i18n';
import { getMouseCapabilityMql } from '../../utils/device';
import { getFirefoxMajorVersion, isFenix } from '../../utils/ua-utils';

import type { DisplayMode } from '../popup-state';
import type { QueryResult } from '../query';

import { CloseButton } from './close';
import { BookIcon, CogIcon, KanjiIcon, PersonIcon, PinIcon } from './icons';

const tabs = [
  { series: 'words', Icon: BookIcon },
  { series: 'kanji', Icon: KanjiIcon },
  { series: 'names', Icon: PersonIcon },
] as const;

type TabBarProps = {
  closeShortcuts?: ReadonlyArray<string>;
  displayMode: DisplayMode;
  enabledTabs: Record<MajorDataSeries, boolean>;
  onClosePopup?: () => void;
  onShowSettings?: () => void;
  onSwitchDictionary?: (newDict: MajorDataSeries) => void;
  onTogglePin?: () => void;
  pinShortcuts?: ReadonlyArray<string>;
  selectedTab: MajorDataSeries;
};

export function TabBar({
  closeShortcuts,
  displayMode,
  enabledTabs,
  onClosePopup,
  onShowSettings,
  onSwitchDictionary,
  onTogglePin,
  pinShortcuts,
  selectedTab,
}: TabBarProps) {
  const { t, langTag } = useLocale();

  // On devices without a mouse, show the pin only if the user needs to unpin.
  const showPin =
    onTogglePin &&
    (getMouseCapabilityMql()?.matches !== false || displayMode === 'pinned');
  const pinLabel = t('popup_pin_label');
  const pinTitle = pinShortcuts?.length
    ? `${pinLabel} (${pinShortcuts.join(' / ')})`
    : pinLabel;
  const settingsLabel = t('popup_settings_label');

  return (
    <div
      class="tab-bar"
      lang={langTag}
      onPointerUp={() => {
        // Dummy event to make Safari not eat clicks on the child links / buttons.
      }}
    >
      <ul class="tabs">
        {tabs.map(({ series, Icon }) => {
          const selected = series === selectedTab;
          return (
            <li
              key={series}
              class={selected || enabledTabs[series] ? 'tab' : 'tab disabled'}
              aria-selected={selected ? 'true' : undefined}
              role="presentation"
            >
              <button
                onClick={
                  !selected && onSwitchDictionary
                    ? (event) => {
                        event.preventDefault();
                        onSwitchDictionary(series);
                      }
                    : undefined
                }
              >
                <Icon />
                <span>{t(`tabs_${series}_label`)}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {showPin && (
        <div class="pin">
          <button
            aria-label={pinLabel}
            title={pinTitle}
            class="pin-button"
            type="button"
            onClick={onTogglePin}
          >
            <PinIcon />
          </button>
        </div>
      )}
      {onShowSettings && canLoadSettingsPage() && (
        <div class="settings">
          <button
            aria-label={settingsLabel}
            title={settingsLabel}
            class="settings-button"
            type="button"
            onClick={onShowSettings}
          >
            <CogIcon />
          </button>
        </div>
      )}
      {onClosePopup && (
        <CloseButton
          onClosePopup={onClosePopup}
          closeShortcuts={closeShortcuts}
        />
      )}
    </div>
  );
}

function canLoadSettingsPage(): boolean {
  // Firefox for Android used to have a bug that when calling
  // `browser.runtime.openOptionsPage` a new tab is opened but nothing is
  // displayed.
  //
  // See: https://bugzilla.mozilla.org/show_bug.cgi?id=1795449
  //
  // That was fixed in Firefox 153.
  return !isFenix() || getFirefoxMajorVersion() >= 153;
}

// We have some slightly complicated logic to determine if we show the words
// tab.
//
// Basically, we show the words tab if there are word results OR we have
// metadata to show and NO name results (since if we have name results we can
// show the metadata there instead).
export function showWordsTab(
  queryResult: QueryResult,
  hasMeta: boolean
): boolean {
  return !!queryResult.words || (hasMeta && !queryResult.names);
}
