import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { NameResult } from '../../background/search-result';

import type { TtsPlaybackHandle } from '../tts-playback-controller';

import { removePopup } from './popup';
import { renderPopup } from './render-popup';
import type { ShowPopupOptions } from './show-popup';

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

it('shows the play shortcut on a standalone name popup button', () => {
  const name: NameResult = {
    id: 1,
    k: ['佐藤'],
    r: ['さとう'],
    tr: [{ det: ['Sato'], type: ['surname'] }],
    matchLen: 2,
  };
  const controller: TtsPlaybackHandle = {
    state: { kind: 'idle' },
    subscribe: () => () => {},
    toggle: () => {},
  };

  const popup = renderPopup(
    {
      resultType: 'full',
      words: null,
      names: { type: 'names', data: [name], matchLen: 2, more: false },
    },
    {
      ...options,
      dictToShow: 'names',
      playbackShortcuts: ['p'],
      ttsPlayback: controller,
    }
  );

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
