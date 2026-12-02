import { h, render } from 'preact';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { NameResult } from '../../background/search-result';

import type { QueryResult } from '../query';
import type { TtsPlaybackHandle } from '../tts-playback-controller';

import { removePopup } from './popup';
import { renderPopup } from './render-popup';
import { type ShowPopupOptions, showPopup } from './show-popup';
import { TabBar } from './tabs';

/**
 * @vitest-environment jsdom
 */

vi.mock('../../common/i18n', () => ({
  useLocale: () => ({ t: (key: string) => key, langTag: 'en' }),
}));

vi.mock('webextension-polyfill', () => ({
  default: {
    i18n: { getMessage: () => '' },
    runtime: { getURL: (path: string) => path },
  },
}));

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi
      .fn()
      .mockImplementation((query: string) => ({
        matches: false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }))
  );
});

afterEach(() => {
  removePopup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const options: ShowPopupOptions = {
  accentDisplay: 'binary',
  bunproDisplay: false,
  copyNextKey: 'c',
  copyState: { kind: 'inactive' },
  dictToShow: 'words',
  dictLang: 'en',
  displayMode: 'hover',
  fontFace: 'system',
  fontSize: 'normal',
  fxData: undefined,
  getCursorClearanceAndPos: () => ({
    cursorClearance: { top: 0, right: 0, bottom: 0, left: 0 },
  }),
  interactive: true,
  isExpanded: true,
  isVerticalText: false,
  kanjiReferences: [],
  pointerType: 'cursor',
  posDisplay: 'expl',
  positionMode: 1,
  popupStyle: 'default',
  preferredUnits: 'metric',
  safeArea: { top: 0, right: 0, bottom: 0, left: 0 },
  showDefinitions: true,
  showPriority: true,
  showRomaji: false,
  switchDictionaryKeys: [],
  tabDisplay: 'none',
  waniKaniVocabDisplay: 'hide',
};

const name: NameResult = {
  id: 1,
  k: ['佐藤'],
  r: ['さとう'],
  tr: [{ det: ['Sato'], type: ['surname'] }],
  matchLen: 2,
};
const namesResult: QueryResult = {
  resultType: 'full',
  words: null,
  names: { type: 'names', data: [name], matchLen: 2, more: false },
};

it('shows the play shortcut on a standalone name popup button', () => {
  const controller: TtsPlaybackHandle = {
    state: { kind: 'idle' },
    subscribe: () => () => {},
    toggle: () => {},
  };

  const popup = renderPopup(namesResult, {
    ...options,
    dictToShow: 'names',
    playbackShortcuts: ['p'],
    ttsPlayback: controller,
  });

  const playButton = popup?.shadowRoot?.querySelector<HTMLButtonElement>(
    'button[aria-label="content_play_readings_label"]'
  );
  expect(playButton?.title).toBe('content_play_readings_label (p)');
});

it('skips a currency-only popup without exchange rates', () => {
  const currencyOptions: ShowPopupOptions = {
    ...options,
    meta: { type: 'currency', value: 1000, matchLen: 5 },
  };

  expect(renderPopup(undefined, currencyOptions)).toBeNull();
  expect(
    renderPopup(undefined, {
      ...currencyOptions,
      fxData: { currency: 'USD', rate: 0.0065, timestamp: 1700000000000 },
    })?.shadowRoot?.querySelector('.content')?.textContent
  ).toContain('6.50');
});

it.each([
  [{ kind: 'active', index: 0, mode: 'mouse' }, '500px'],
  [{ kind: 'error', index: 0, mode: 'touch' }, '500px'],
  [{ kind: 'active', index: 0, mode: 'keyboard' }, ''],
] satisfies Array<[ShowPopupOptions['copyState'], string]>)(
  'preserves the previous height only for a copy overlay (%j)',
  (copyState, minHeight) => {
    const result = showPopup(namesResult, {
      ...options,
      dictToShow: 'names',
      positionMode: 0,
      copyState,
      previousHeight: 500,
    });

    expect(result?.popup.style.getPropertyValue('--tenten-min-height')).toBe(
      minHeight
    );
  }
);

it('keeps the copy overlay height floor when the viewport caps the height', () => {
  vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(
    400
  );

  const result = showPopup(namesResult, {
    ...options,
    dictToShow: 'names',
    fixedPosition: {
      x: 5,
      y: 5,
      anchor: 'left',
      direction: 'disjoint',
      side: 'disjoint',
    },
    copyState: { kind: 'active', index: 0, mode: 'mouse' },
    previousHeight: 500,
  });

  const styles = result!.popup.style;
  expect(styles.getPropertyValue('--tenten-min-height')).toBe('500px');
  expect(styles.getPropertyValue('--tenten-max-height')).toBe('390px');
});

it('reports the height after wrapping to a width cap without an arrow', () => {
  vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(800);
  vi.spyOn(globalThis, 'getComputedStyle').mockImplementation(() => {
    const host = document.getElementById('tenten-ja-window');
    const style = document.createElement('div').style;
    style.height = host?.style.getPropertyValue('--tenten-max-width')
      ? '100px'
      : '50px';
    return style;
  });

  const result = showPopup(namesResult, {
    ...options,
    dictToShow: 'names',
    displayMode: 'ghost',
    fixedPosition: {
      x: 700,
      y: 5,
      anchor: 'left',
      direction: 'disjoint',
      side: 'disjoint',
    },
  });

  expect(result?.size.height).toBe(100);
});

it.each(['top', 'none'] as const)(
  'renders one working close button with tab display "%s"',
  (tabDisplay) => {
    const onClosePopup = vi.fn<() => void>();
    const popup = renderPopup(namesResult, {
      ...options,
      dictToShow: 'names',
      tabDisplay,
      onClosePopup,
      closeShortcuts: ['Esc'],
    });

    const window = popup!.shadowRoot!.querySelector('.window')!;
    const controls = window.querySelector(
      tabDisplay === 'top'
        ? ':scope > .tab-bar'
        : ':scope > .close-button-wrapper'
    );
    const button = controls?.querySelector<HTMLButtonElement>('.close-button');

    expect(window.querySelectorAll('.close-button')).toHaveLength(1);
    expect(button?.title).toBe('popup_close_label (Esc)');
    button?.click();
    expect(onClosePopup).toHaveBeenCalledOnce();
  }
);

it.each([
  [{ kind: 'active', mode: 'keyboard', index: 0 }, 'content_copy_keys_label'],
  [
    { kind: 'finished', mode: 'mouse', index: 0, type: 'entry' },
    'content_copied_entry',
  ],
  [{ kind: 'error', mode: 'keyboard', index: 0 }, 'content_copy_error'],
  [{ kind: 'inactive' }, 'content_database_updating'],
] satisfies Array<[ShowPopupOptions['copyState'], string]>)(
  'shows the status for %j and handles swipes on the wrapped content',
  (copyState, message) => {
    const onSwitchDictionary =
      vi.fn<NonNullable<ShowPopupOptions['onSwitchDictionary']>>();
    const popup = renderPopup(
      { ...namesResult, resultType: 'db-updating' },
      {
        ...options,
        dictToShow: 'names',
        tabDisplay: 'top',
        copyState,
        onSwitchDictionary,
      }
    );
    const wrapper = popup!.shadowRoot!.querySelector('.status-bar-wrapper')!;
    expect(wrapper.querySelector('.status-bar')?.textContent).toContain(
      message
    );

    const content = wrapper.querySelector('.content')!;
    for (const [type, pageX] of [
      ['touchstart', 100],
      ['touchend', 20],
    ] as const) {
      content.dispatchEvent(
        new TouchEvent(type, {
          bubbles: true,
          changedTouches: [{ pageX, pageY: 60 } as Touch],
        })
      );
    }
    expect(onSwitchDictionary).toHaveBeenCalledExactlyOnceWith('next');
  }
);

it('keeps tab controls focused when the selected tab changes in place', () => {
  const mount = document.createElement('div');
  document.body.append(mount);

  try {
    const props = {
      displayMode: 'hover',
      enabledTabs: { words: true, kanji: true, names: true },
    } as const;

    render(h(TabBar, { ...props, selectedTab: 'words' }), mount);
    const namesTab = mount.querySelector<HTMLButtonElement>(
      '.tab:last-child button'
    )!;
    namesTab.focus();

    render(h(TabBar, { ...props, selectedTab: 'names' }), mount);
    expect(document.activeElement).toBe(namesTab);
    expect(namesTab.parentElement?.getAttribute('aria-selected')).toBe('true');
  } finally {
    render(null, mount);
    mount.remove();
  }
});
