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
      // The flashcard excerpt stops at the same blocks.
      expect(result?.sourceContext?.excerpt.prelude).toEqual([]);
      expect(result?.sourceContext?.excerpt.source).toEqual(['本文の文']);
    });

    it('reads across line breaks, like the lookup', () => {
      container.innerHTML = '<p>今日は<br>いい天気です。<br>次の文</p>';

      const result = scanFrom('今日');
      expect(result?.text).toBe('今日はいい天気です');
      expect(result?.sourceContext?.sentence).toEqual({
        text: '今日はいい天気です。',
        offset: 0,
        truncated: 'none',
      });
      expect(result?.sourceContext?.excerpt.prelude).toEqual([]);
      expect(result?.sourceContext?.excerpt.source).toEqual([
        '今日はいい天気です。',
      ]);
    });

    it('stops at block elements with no text', () => {
      container.innerHTML = '<div>見出し<hr>本文です</div>';
      expect(scanFrom('本文')?.sourceContext?.sentence).toEqual({
        text: '本文です',
        offset: 0,
        truncated: 'none',
      });

      container.innerHTML = '<div>前の文<div></div>後の文です</div>';
      expect(scanFrom('後の文')?.sourceContext?.sentence?.text).toBe(
        '後の文です'
      );
    });

    it('ignores hidden block elements', () => {
      container.innerHTML = '<div>一つの<hr style="display: none">文です</div>';
      expect(scanFrom('文です')?.sourceContext?.sentence?.text).toBe(
        '一つの文です'
      );
    });

    it('stops at a nested block right after the looked-up text', () => {
      container.innerHTML = '本文の文<div>後ろ</div>続き';
      expect(scanFrom('本文')?.sourceContext?.sentence?.text).toBe('本文の文');

      container.innerHTML =
        '<ul><li>果物<ul><li>りんご</li></ul>その他</li></ul>';
      expect(scanFrom('果物')?.sourceContext?.sentence?.text).toBe('果物');
    });

    it('stops at newlines in preformatted text', () => {
      container.innerHTML =
        '<div style="white-space: pre-wrap">今日は晴れ\n明日は雨です</div>';
      expect(scanFrom('明日')?.sourceContext?.sentence?.text).toBe(
        '明日は雨です'
      );
      expect(scanFrom('今日')?.sourceContext?.sentence?.text).toBe(
        '今日は晴れ'
      );
    });

    it('ignores newlines that show as spaces', () => {
      container.innerHTML = '<p>今日は\n晴れです</p>';
      expect(scanFrom('晴れ')?.sourceContext?.sentence?.text).toBe(
        '今日は晴れです'
      );
    });

    it('ignores newlines that show as spaces in a shadow root', () => {
      const host = document.createElement('div');
      container.append(host);
      const shadowRoot = host.attachShadow({ mode: 'open' });
      shadowRoot.innerHTML =
        '\n  <span>今日は</span>\n  <span>晴れです</span>\n';

      const result = scanText({
        startPosition: {
          offsetNode: shadowRoot.querySelectorAll('span')[1]!
            .firstChild as Text,
          offset: 0,
        },
        matchCurrency: false,
        maxLength: 16,
      });
      expect(result?.sourceContext?.sentence?.text).toBe('今日は 晴れです');
    });

    it('stops at newlines in a detached text node', () => {
      // We scan a detached copy of a <textarea> value.
      const result = scanText({
        startPosition: {
          offsetNode: document.createTextNode('一行目\n二行目です'),
          offset: 4,
        },
        matchCurrency: false,
        maxLength: 16,
      });
      expect(result?.sourceContext?.sentence?.text).toBe('二行目です');
    });

    it.each([
      { name: 'with', role: ' role="presentation"' },
      { name: 'without', role: '' },
    ])(
      'reads across the line breaks in a pdf.js text layer $name a role',
      ({ role }) => {
        // Based on the pdf.js vertical text markup in get-text.browser.test.ts.
        // pdf.js builds this markup without whitespace between the elements.
        const chars = ['一', '生', '懸', '命', '、'];
        container.innerHTML = `<div class="textLayer" style="width: 10px; height: 120px">${chars
          .map(
            (char, i) =>
              `<span style="position: absolute; left: 1.764px; top: ${26.745 + i * 18.71}px; font-size: 16.5338px; font-family: monospace;" role="presentation" dir="ltr">${char}</span><br${role}>`
          )
          .join('')}</div>`;

        const result = scanFrom('一');
        expect(result?.text).toBe('一生懸命');
        expect(result?.sourceContext?.sentence).toEqual({
          text: '一生懸命、',
          offset: 0,
          truncated: 'none',
        });
        expect(result?.sourceContext?.excerpt.source).toEqual(['一生懸命、']);
      }
    );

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
