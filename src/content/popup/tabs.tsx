import type { MajorDataSeries } from '@birchill/jpdict-idb';
import browser from 'webextension-polyfill';

import { html } from '../../utils/builder';
import { getMouseCapabilityMql } from '../../utils/device';
import { getFirefoxMajorVersion, isFenix } from '../../utils/ua-utils';

import type { DisplayMode } from '../popup-state';
import type { QueryResult } from '../query';

import { appendCloseButton } from './close';
import {
  renderBook,
  renderCog,
  renderKanjiIcon,
  renderPerson,
  renderPin,
} from './icons';
import { getLangTag } from './lang-tag';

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

export function TabBar(props: TabBarProps) {
  // Populate the legacy controls before Expandable measures the popup.
  return (
    <div
      class="tab-bar"
      lang={getLangTag()}
      onPointerUp={() => {
        // Dummy event to make Safari not eat clicks on the child links / buttons.
      }}
      ref={(element) => {
        if (element) {
          populateTabBar(element, props);
        }
      }}
    />
  );
}

function populateTabBar(
  tabBar: HTMLElement,
  {
    closeShortcuts,
    displayMode,
    enabledTabs,
    onClosePopup,
    onShowSettings,
    onSwitchDictionary,
    onTogglePin,
    pinShortcuts,
    selectedTab,
  }: TabBarProps
): void {
  tabBar.replaceChildren();

  const list = html('ul', { class: 'tabs' });

  const sections: Array<{
    series: MajorDataSeries;
    renderIcon: () => SVGElement;
  }> = [
    { series: 'words', renderIcon: renderBook },
    { series: 'kanji', renderIcon: renderKanjiIcon },
    { series: 'names', renderIcon: renderPerson },
  ];
  for (const { series, renderIcon } of sections) {
    const li = html('li', { class: 'tab', role: 'presentation' });

    if (series === selectedTab) {
      li.setAttribute('aria-selected', 'true');
    } else if (!enabledTabs[series]) {
      li.classList.add('disabled');
    }

    // We use a button because if it's a link there will be a little tooltip
    // show in the corner of the browser when the user hovers over the tab.
    const button = html('button', {});
    if (series !== selectedTab && onSwitchDictionary) {
      button.onclick = (event: Event) => {
        event.preventDefault();
        onSwitchDictionary(series);
      };
    }
    li.append(button);

    const icon = renderIcon();
    icon.classList.add('icon');
    button.append(icon);

    button.append(
      html('span', {}, browser.i18n.getMessage(`tabs_${series}_label`))
    );

    list.append(li);
  }
  tabBar.append(list);

  // We don't want to show the pin on devices that don't have a mouse since it's
  // generally not useful there (and just takes up room).
  //
  // If, however, the user somehow managed to get the popup into a pinned state,
  // we should show the icon just so they don't get confused (and can get out of
  // that state).
  const showPin =
    onTogglePin &&
    (getMouseCapabilityMql()?.matches !== false || displayMode === 'pinned');
  if (showPin) {
    tabBar.append(renderPinButton(onTogglePin, pinShortcuts || []));
  }

  if (onShowSettings && canLoadSettingsPage()) {
    tabBar.append(renderSettingsButton(onShowSettings));
  }

  if (onClosePopup) {
    const close = html('div', { class: 'close' });
    appendCloseButton(close, onClosePopup, closeShortcuts || []);
    tabBar.append(close);
  }
}

function renderPinButton(
  onTogglePin: () => void,
  pinShortcuts: ReadonlyArray<string>
): HTMLElement {
  const label = browser.i18n.getMessage('popup_pin_label');
  const title = pinShortcuts.length
    ? `${label} (${pinShortcuts.join(' / ')})`
    : label;
  const pinButton = html(
    'button',
    { 'aria-label': label, title, class: 'pin-button', type: 'button' },
    renderPin()
  );
  pinButton.onclick = onTogglePin;

  return html('div', { class: 'pin' }, pinButton);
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

function renderSettingsButton(onShowSettings: () => void): HTMLElement {
  const label = browser.i18n.getMessage('popup_settings_label');
  const settingsButton = html(
    'button',
    {
      'aria-label': label,
      title: label,
      class: 'settings-button',
      type: 'button',
    },
    renderCog()
  );
  settingsButton.onclick = onShowSettings;

  return html('div', { class: 'settings' }, settingsButton);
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
