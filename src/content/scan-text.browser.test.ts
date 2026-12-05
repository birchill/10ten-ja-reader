import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';

import type { scanText as scanTextFn } from './scan-text';

declare global {
  var browser: any;
  var chrome: any;
}

describe('scanText', () => {
  let previousChromeObject: any;
  let previousBrowserObject: any;

  let scanText: typeof scanTextFn;

  beforeAll(async () => {
    // Make sure the webextension polyfill believes we are in an extension
    // context.
    previousChromeObject = globalThis.chrome;
    globalThis.chrome = { runtime: { id: 'test' } };

    // Polyfill any browser APIs we use.
    previousBrowserObject = globalThis.browser;
    globalThis.browser = {
      // <-- Put polyfills for any browser APIs we use in here
    };

    ({ scanText } = await import('./scan-text'));
  });

  afterAll(() => {
    globalThis.browser = previousBrowserObject;
    globalThis.chrome = previousChromeObject;
  });

  describe('synthetic text nodes', () => {
    it('scans detached Google Docs text with bullet prelude context', () => {
      const scanNode = document.createTextNode('テスト');
      const container = document.createElement('span');
      container.append(document.createTextNode('●'), scanNode);

      const result = scanText({
        startPosition: { offsetNode: scanNode, offset: 0 },
        matchCurrency: true,
      });

      expect(result).toMatchObject({
        text: 'テスト',
        textRange: [{ node: scanNode, start: 0, end: 3 }],
      });
    });
  });

  describe('source sentence', () => {
    let container: HTMLElement;

    beforeEach(() => {
      container = document.createElement('div');
      document.body.append(container);
    });

    afterEach(() => {
      container.remove();
    });

    function scanFrom(text: string, offset = 0) {
      const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        const index = node.data.indexOf(text);
        if (index !== -1) {
          return scanText({
            startPosition: { offsetNode: node, offset: index + offset },
            matchCurrency: false,
            maxLength: 16,
          });
        }
      }
      throw new Error(`Could not find text: ${text}`);
    }

    it('stops at the start and end of a nested block', () => {
      container.innerHTML = '見出し<p>段落です</p>本文の文<div>後ろ</div>';

      const result = scanFrom('本文');

      expect(result?.sourceContext?.sentence).toEqual({
        text: '本文の文',
        offset: 0,
        truncated: 'none',
      });
      // The flashcard context still runs across the blocks.
      expect(result?.sourceContext?.prelude).toEqual(['見出し段落です']);
    });

    it('stops at line breaks', () => {
      container.innerHTML = '<p>一行目です<br>二行目の文<br>三行目</p>';

      expect(scanFrom('二行目', 1)?.sourceContext?.sentence).toEqual({
        text: '二行目の文',
        offset: 1,
        truncated: 'none',
      });
      expect(scanFrom('一行目')?.sourceContext?.sentence).toEqual({
        text: '一行目です',
        offset: 0,
        truncated: 'none',
      });
    });

    it('ignores hidden line breaks', () => {
      container.innerHTML =
        '<p>一行目と<br style="display: none">同じ文です。</p>';

      expect(scanFrom('同じ')?.sourceContext?.sentence).toEqual({
        text: '一行目と同じ文です。',
        offset: 4,
        truncated: 'none',
      });
    });

    it('reads ruby base text and measures the offset within it', () => {
      container.innerHTML =
        '<p>前の文。今日は<ruby>漢字<rp>(</rp><rt>かんじ</rt><rp>)</rp></ruby>を勉強する。次の文。</p>';

      expect(scanFrom('字')?.sourceContext?.sentence).toEqual({
        text: '今日は漢字を勉強する。',
        offset: 4,
        truncated: 'none',
      });
      expect(scanFrom('を勉強')?.sourceContext?.sentence).toEqual({
        text: '今日は漢字を勉強する。',
        offset: 5,
        truncated: 'none',
      });
    });

    it('reads ruby transcriptions when looking up a transcription', () => {
      container.innerHTML =
        '<p>今日は<ruby>漢字<rp>(</rp><rt>かんじ</rt><rp>)</rp></ruby>を勉強する。</p>';

      expect(scanFrom('じ')?.sourceContext?.sentence).toEqual({
        text: '今日はかんじを勉強する。',
        offset: 5,
        truncated: 'none',
      });
    });
  });
});
