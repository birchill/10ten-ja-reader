import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from 'vitest';

import {
  MAX_SOURCE_CONTEXT_POSTLUDE_LENGTH,
  MAX_SOURCE_CONTEXT_PRELUDE_LENGTH,
  type SourceRuby,
} from './flashcards/source-context';
import type {
  clearPreviousResult as clearPreviousResultFn,
  getTextAtPoint as getTextAtPointFn,
} from './get-text';
import { makeMonospace } from './get-text-test-utils';

declare global {
  var browser: any;
  var chrome: any;
}

describe('getTextAtPoint (source context)', () => {
  let testDiv: HTMLDivElement;
  let notoSansJp: FontFace | undefined;

  let previousChromeObject: any;
  let previousBrowserObject: any;

  let getTextAtPoint: typeof getTextAtPointFn;
  let clearPreviousResult: typeof clearPreviousResultFn;

  beforeAll(async () => {
    // Make sure the webextension polyfill believes we are in an extension
    // context.
    previousChromeObject = globalThis.chrome;
    globalThis.chrome = { runtime: { id: 'test' } };

    // Polyfill any browser APIs we use.
    //
    // This is also needed so that the webextension polyfill doesn't attempt to
    // polyfill the browser object.
    previousBrowserObject = globalThis.browser;
    globalThis.browser = {
      // <-- Put polyfills for any browser APIs we use in here
    };

    ({ getTextAtPoint, clearPreviousResult } = await import('./get-text'));

    // Make Noto Sans JP available so we have a consistent Japanese font even in
    // CI.
    notoSansJp = new FontFace('Noto Sans JP', 'url(/fonts/NotoSansJP.woff2)', {
      weight: '100 900',
      style: 'normal',
      display: 'block',
    });
    await notoSansJp.load();
    document.fonts.add(notoSansJp);
  });

  afterAll(() => {
    if (notoSansJp) {
      document.fonts.delete(notoSansJp);
      notoSansJp = undefined;
    }

    globalThis.browser = previousBrowserObject;
    globalThis.chrome = previousChromeObject;
  });

  beforeEach(() => {
    testDiv = document.createElement('div');
    testDiv.setAttribute('id', 'test-div');
    testDiv.style.position = 'fixed';
    testDiv.style.top = '0px';
    document.body.append(testDiv);
  });

  afterEach(() => {
    testDiv.remove();
    clearPreviousResult();
  });

  it('handles simple text', () => {
    testDiv.innerHTML = '<p>とっても素敵です。</p>';
    const textNode = testDiv.querySelector('p')!.firstChild as Text;

    const result = getTextAtPoint({ point: getPoint(textNode, 4) });

    expect(result?.sourceContext).toEqual(
      sourceContext(['とっても'], ['素敵です。'])
    );
  });

  it('handles multiple elements', () => {
    testDiv.innerHTML =
      '<p>前の段</p><p>それは<i>とっても</i><b id=target>素敵</b>です。</p><p>次の段</p>';
    const textNode = testDiv.querySelector('#target')!.firstChild as Text;

    const result = getTextAtPoint({ point: getPoint(textNode, 0) });

    expect(result?.sourceContext).toEqual(
      sourceContext(['それはとっても'], ['素敵です。'])
    );
  });

  it('trims the prelude by hard stops', () => {
    testDiv.innerHTML = '<p>ほら！ほら！とっても素敵です。</p>';
    const textNode = testDiv.querySelector('p')!.firstChild as Text;

    const result = getTextAtPoint({ point: getPoint(textNode, 10) });

    expect(result?.sourceContext).toEqual(
      sourceContext(['とっても'], ['素敵です。'])
    );
  });

  it('trims the source by hard stops', () => {
    // When we look for text to look up, we'll stop at the comma (、 ).
    // This test checks that we continue accumulating the context after that and
    // trim it at the first full stop (。) instead.
    testDiv.innerHTML =
      '<p>とっても素敵で、<b>ワンダフル</b>です。本当に。</p>';
    const textNode = testDiv.querySelector('p')!.firstChild as Text;

    const result = getTextAtPoint({ point: getPoint(textNode, 4) });

    expect(result?.sourceContext).toEqual(
      sourceContext(['とっても'], ['素敵で、ワンダフルです。'])
    );
  });

  it('trims whitespace', () => {
    testDiv.innerHTML = '<p>ハロー。\n   とっても素敵です。</p>';
    const textNode = testDiv.querySelector('p')!.firstChild as Text;

    const result = getTextAtPoint({ point: getPoint(textNode, 12) });

    expect(result?.sourceContext).toEqual(
      sourceContext(['とっても'], ['素敵です。'])
    );
  });

  it('collapses whitespace', () => {
    testDiv.innerHTML = '<p> とっ\nても\n\t  素敵\nです   。 </p>';
    const textNode = testDiv.querySelector('p')!.firstChild as Text;

    const result = getTextAtPoint({ point: getPoint(textNode, 9) });

    expect(result?.sourceContext).toEqual(
      sourceContext(['とっても '], ['素敵です 。'])
    );
  });

  it('normalizes the text', () => {
    testDiv.innerHTML = `<p>ﾄｯﾃﾓ素敵${'です'.normalize('NFD')}。</p>`;
    const textNode = testDiv.querySelector('p')!.firstChild as Text;

    const result = getTextAtPoint({ point: getPoint(textNode, 4) });

    expect(result?.sourceContext).toEqual(
      sourceContext(['トッテモ'], ['素敵です。'])
    );
  });

  it('trims whitespace before ruby nodes', () => {
    testDiv.innerHTML =
      '<p>ハロー。\n   <ruby id=target>素敵<rt>すてき</rt></ruby>です。</p>';
    const textNode = testDiv.querySelector('#target')!.firstChild as Text;

    const result = getTextAtPoint({ point: getPoint(textNode, 0) });

    expect(result?.sourceContext).toEqual(
      sourceContext(
        [],
        [{ base: ['素敵'], transcription: ['すてき'] }, 'です。']
      )
    );
  });

  it('trims the prelude by max length', () => {
    const prefix = 'とっても';
    const excessivePrelude = prefix.repeat(
      Math.ceil(MAX_SOURCE_CONTEXT_PRELUDE_LENGTH / prefix.length) + 1
    );
    const startPoint = excessivePrelude.length;
    testDiv.innerHTML = `<p>${excessivePrelude}素敵です。</p>`;
    const textNode = testDiv.querySelector('p')!.firstChild as Text;

    const result = getTextAtPoint({ point: getPoint(textNode, startPoint) });

    const trimmedPrelude =
      '…' + excessivePrelude.slice(-MAX_SOURCE_CONTEXT_PRELUDE_LENGTH + 1);
    expect(result?.sourceContext).toEqual(
      sourceContext([trimmedPrelude], ['素敵です。'])
    );
  });

  it('trims the source by max length', () => {
    // Major ちょんまげマーチ vibes going on here
    const suffix = 'でござる';
    const maxLookupLength = 16;
    const maxSourceLength =
      maxLookupLength + MAX_SOURCE_CONTEXT_POSTLUDE_LENGTH;
    const maxSuffixLength = maxSourceLength - '素敵'.length;
    const excessiveSuffix = suffix.repeat(
      Math.ceil(maxSuffixLength / suffix.length) + 1
    );
    testDiv.innerHTML = `<p>とっても素敵${excessiveSuffix}。</p>`;
    const textNode = testDiv.querySelector('p')!.firstChild as Text;

    const result = getTextAtPoint({
      point: getPoint(textNode, 4),
      maxLength: maxLookupLength,
    });

    const trimmedSource =
      '素敵' + excessiveSuffix.substring(0, maxSuffixLength - 1) + '…';
    expect(result?.sourceContext).toEqual(
      sourceContext(['とっても'], [trimmedSource])
    );
  });

  it('converts ruby nodes in the prelude', () => {
    testDiv.innerHTML = '<p><ruby>凄<rt>すご</rt></ruby>く素敵です。</p>';
    const textNode = testDiv.querySelector('p')!.childNodes[1] as Text;

    const result = getTextAtPoint({ point: getPoint(textNode, 1) });

    expect(result?.sourceContext).toEqual(
      sourceContext(
        [{ base: ['凄'], transcription: ['すご'] }, 'く'],
        ['素敵です。']
      )
    );
  });

  it('converts ruby nodes in the source', () => {
    testDiv.innerHTML =
      '<p>素敵な<ruby>選<rt>せん</rt></ruby><ruby>TAXI<rt>タクシー</rt></ruby>。</p>';
    const textNode = testDiv.querySelector('p')!.firstChild as Text;

    const result = getTextAtPoint({ point: getPoint(textNode, 0) });

    expect(result?.sourceContext).toEqual(
      sourceContext(
        [],
        [
          '素敵な',
          { base: ['選'], transcription: ['せん'] },
          { base: ['TAXI'], transcription: ['タクシー'] },
          '。',
        ]
      )
    );
  });

  it('converts mono ruby nodes', () => {
    testDiv.innerHTML =
      '<p><ruby>今<span>日</span><rt><span>きょ</span>う</rt>中<rt>じゅう</rt></ruby>にご<ruby>提<rt>てい</rt>出<rt>しゅつ</rt></ruby>ください。</p>';
    const textNode = testDiv.querySelector('p')!.childNodes[1] as Text;

    const result = getTextAtPoint({ point: getPoint(textNode, 1) });

    expect(result?.sourceContext).toEqual(
      sourceContext(
        [{ base: ['今日', '中'], transcription: ['きょう', 'じゅう'] }, 'に'],
        [
          'ご',
          { base: ['提', '出'], transcription: ['てい', 'しゅつ'] },
          'ください。',
        ]
      )
    );
  });

  it('converts mono ruby nodes with empty transcriptions', () => {
    testDiv.innerHTML =
      '<p><ruby>駆<rt>か</rt>け<rt></rt>込<rt>こ</rt>み</ruby></p>';
    const textNode = testDiv.querySelector('p')!.firstChild!.firstChild as Text;

    const result = getTextAtPoint({ point: getPoint(textNode, 0) });

    expect(result?.sourceContext).toEqual(
      sourceContext(
        [],
        [{ base: ['駆', 'け', '込', 'み'], transcription: ['か', '', 'こ'] }]
      )
    );
  });

  it('converts mono ruby nodes with empty base spans', () => {
    // Ok, this example doesn't make sense, but it will do
    testDiv.innerHTML =
      '<p><ruby>駆<rt>か</rt><rt>け</rt>込<rt>こ</rt>み</ruby></p>';
    const textNode = testDiv.querySelector('p')!.firstChild!.firstChild as Text;

    const result = getTextAtPoint({ point: getPoint(textNode, 0) });

    expect(result?.sourceContext).toEqual(
      sourceContext(
        [],
        [{ base: ['駆', '', '込', 'み'], transcription: ['か', 'け', 'こ'] }]
      )
    );
  });

  it('converts from part-way through a ruby base span', () => {
    testDiv.innerHTML =
      '<p>これは<ruby>指揮隊車<rt>しきたいしゃ</rt></ruby>です。</p>';
    const textNode = testDiv.querySelector('p')!.childNodes[1]
      .firstChild as Text;

    const result = getTextAtPoint({ point: getPoint(textNode, 2) });

    expect(result?.sourceContext).toEqual(
      sourceContext(
        ['これは'],
        [{ base: ['指揮隊車'], transcription: ['しきたいしゃ'] }, 'です。'],
        2
      )
    );
  });

  it('converts from part-way through a mono ruby base', () => {
    testDiv.innerHTML =
      '<p>注意：<ruby>駆<rt>か</rt>け<rt></rt>込<rt>こ</rt>み</ruby><ruby>乗車<rt>じょうしゃ</rt></ruby>はキケンです。</p>';
    const textNode = testDiv.querySelector('p')!.childNodes[1]
      .childNodes[4] as Text;

    const result = getTextAtPoint({ point: getPoint(textNode, 0) });

    expect(result?.sourceContext).toEqual(
      sourceContext(
        ['注意：'],
        [
          { base: ['駆', 'け', '込', 'み'], transcription: ['か', '', 'こ'] },
          { base: ['乗車'], transcription: ['じょうしゃ'] },
          'はキケンです。',
        ],
        2,
        false
      )
    );
  });

  it('converts from the end of a ruby base span', () => {
    testDiv.innerHTML =
      '<p>これは<ruby>指揮隊車<rt>しきたいしゃ</rt></ruby>です。</p>';
    const textNode = testDiv.querySelector('p')!.childNodes[1]
      .firstChild as Text;

    const result = getTextAtPoint({ point: getPoint(textNode, 4) });

    expect(result?.sourceContext).toEqual(
      sourceContext(
        ['これは', { base: ['指揮隊車'], transcription: ['しきたいしゃ'] }],
        ['です。']
      )
    );
  });

  it('converts from the start of a ruby base span', () => {
    testDiv.innerHTML =
      '<p>これは<ruby>指揮隊車<rt>しきたいしゃ</rt></ruby>です。</p>';
    const textNode = testDiv.querySelector('p')!.childNodes[1]
      .firstChild as Text;

    const result = getTextAtPoint({ point: getPoint(textNode, 0) });

    expect(result?.sourceContext).toEqual(
      sourceContext(
        ['これは'],
        [{ base: ['指揮隊車'], transcription: ['しきたいしゃ'] }, 'です。']
      )
    );
  });

  it('converts adjacent ruby', () => {
    testDiv.innerHTML =
      '<p><ruby>予防<rt>よぼう</rt></ruby><ruby>接種<rt>せっしゅ</rt></ruby></p>';
    const textNode = testDiv.querySelector('p')!.childNodes[1]
      .firstChild as Text;

    const result = getTextAtPoint({ point: getPoint(textNode, 1) });

    expect(result?.sourceContext).toEqual(
      sourceContext(
        [{ base: ['予防'], transcription: ['よぼう'] }],
        [{ base: ['接種'], transcription: ['せっしゅ'] }],
        1
      )
    );
  });

  it('converts adjacent ruby at start', () => {
    testDiv.innerHTML =
      '<p><ruby>予防<rt>よぼう</rt></ruby><ruby>接種<rt>せっしゅ</rt></ruby></p>';
    const textNode = testDiv.querySelector('p')!.childNodes[1]
      .firstChild as Text;

    const result = getTextAtPoint({ point: getPoint(textNode, 0) });

    expect(result?.sourceContext).toEqual(
      sourceContext(
        [{ base: ['予防'], transcription: ['よぼう'] }],
        [{ base: ['接種'], transcription: ['せっしゅ'] }]
      )
    );
  });

  it('converts from part-way through a ruby transcription span', () => {
    testDiv.innerHTML =
      '<p>これは<ruby>指揮隊車<rt id=target>しきたいしゃ</rt></ruby>です。</p>';
    const textNode = testDiv.querySelector('#target')!.firstChild as Text;

    const result = getTextAtPoint({ point: getPoint(textNode, 2) });

    expect(result?.sourceContext).toEqual(
      sourceContext(
        ['これは'],
        [{ base: ['指揮隊車'], transcription: ['しきたいしゃ'] }, 'です。'],
        2,
        true
      )
    );
  });

  it('converts from part-way through a mono ruby transcription', () => {
    testDiv.innerHTML =
      '<p><ruby>予防<rt>よぼう</rt>接種<rt id=target>せっしゅ</rt></ruby></p>';
    const textNode = testDiv.querySelector('#target')!.firstChild as Text;

    const result = getTextAtPoint({ point: getPoint(textNode, 2) });

    expect(result?.sourceContext).toEqual(
      sourceContext(
        [],
        [{ base: ['予防', '接種'], transcription: ['よぼう', 'せっしゅ'] }],
        5,
        true
      )
    );
  });

  // We're not _too_ fussed about nested ruby but we should check nothing blows
  // up if we encounter it.
  it('handles nested ruby (start in transcription)', () => {
    testDiv.innerHTML = `<ruby><ruby>牧<rt id=target>ぼく</rt></ruby><rt>まき</rt></ruby
      ><ruby><ruby>場<rt>じょう</rt></ruby><rt>ば</rt></ruby>`;
    const textNode = testDiv.querySelector('#target')!.firstChild as Text;

    const result = getTextAtPoint({ point: getPoint(textNode, 1) });

    expect(result?.sourceContext).toEqual(
      sourceContext(
        [],
        [
          { base: ['牧'], transcription: ['ぼく'] },
          { base: ['場'], transcription: ['じょう'] },
        ],
        1,
        true
      )
    );
  });

  it('handles nested ruby (start in nested transcription)', () => {
    testDiv.innerHTML = `<ruby><ruby>牧<rt>ぼく</rt></ruby><rt id=target>まき</rt></ruby
      ><ruby><ruby>場<rt>じょう</rt></ruby><rt>ば</rt></ruby>`;
    const textNode = testDiv.querySelector('#target')!.firstChild as Text;

    const result = getTextAtPoint({ point: getPoint(textNode, 0) });

    expect(result?.sourceContext).toEqual(
      sourceContext(
        [],
        [
          { base: ['牧'], transcription: ['まき'] },
          { base: ['場'], transcription: ['ば'] },
        ],
        0,
        true
      )
    );
  });

  it('handles nested ruby (start in base)', () => {
    testDiv.innerHTML = `<ruby><ruby id=target>牧<rt>ぼく</rt></ruby><rt>まき</rt></ruby
      ><ruby><ruby>場<rt>じょう</rt></ruby><rt>ば</rt></ruby>`;
    const textNode = testDiv.querySelector('#target')!.firstChild as Text;

    const result = getTextAtPoint({ point: getPoint(textNode, 0) });

    expect(result?.sourceContext).toEqual(
      sourceContext(
        [],
        [
          { base: ['牧'], transcription: ['ぼく'] },
          { base: ['場'], transcription: ['じょう'] },
        ],
        0
      )
    );
  });

  it('skips rp nodes', () => {
    testDiv.innerHTML =
      '<p><ruby>凄<rp>(</rp><rt>すご</rt><rp>)</rp></ruby>く<ruby id=target>素敵<rp>(</rp><rt>すてき</rt><rp>)</rp></ruby>です。</p>';
    const textNode = testDiv.querySelector('#target')!.firstChild as Text;

    const result = getTextAtPoint({ point: getPoint(textNode, 0) });

    expect(result?.sourceContext).toEqual(
      sourceContext(
        [{ base: ['凄'], transcription: ['すご'] }, 'く'],
        [{ base: ['素敵'], transcription: ['すてき'] }, 'です。']
      )
    );
  });

  it('handles text input', () => {
    testDiv.innerHTML =
      '<p>入力：<input id=target type="text" value="あいうえお">☆必須</p>';
    const inputNode = testDiv.querySelector('#target') as HTMLInputElement;

    makeMonospace(inputNode, 20);
    const bbox = inputNode.getBoundingClientRect();
    const point = { x: bbox.left + 22, y: bbox.top + bbox.height / 2 };

    const result = getTextAtPoint({ point });

    // We only get the input contents because we end up creating a mirror
    // element to work from which isn't in the document.
    //
    // (That's fine for now. It probably wouldn't make sense to pick up context
    // from surrounding elements anyway.)
    expect(result?.sourceContext).toEqual(sourceContext(['あ'], ['いうえお']));
  });

  describe('sentence', () => {
    it('reads the whole sentence past a 。 inside a quote', () => {
      testDiv.innerHTML =
        '<p>前の文です。彼は「行こう。」と言った、<ruby>今日<rt>きょう</rt></ruby>は晴れです！明日は雨。</p>';
      const textNode = testDiv.querySelector('p')!.childNodes[2] as Text;

      const result = getTextAtPoint({ point: getPoint(textNode, 1) });

      // The excerpt stops at the first 。 even inside the quote.
      expect(result?.sourceContext?.excerpt).toEqual({
        prelude: [
          '」と言った、',
          { base: ['今日'], transcription: ['きょう'] },
          'は',
        ],
        source: ['晴れです！'],
        sourceOffset: 0,
      });
      expect(result?.sourceContext?.sentence).toEqual({
        text: '彼は「行こう。」と言った、今日は晴れです！',
        offset: 16,
        truncated: 'none',
      });
    });

    it('stops at the start and end of a nested block', () => {
      testDiv.innerHTML = '見出し<p>段落です</p>本文の文<div>後ろ</div>';
      const textNode = testDiv.childNodes[2] as Text;

      const result = getTextAtPoint({ point: getPoint(textNode, 0) });

      expect(result?.sourceContext?.sentence).toEqual({
        text: '本文の文',
        offset: 0,
        truncated: 'none',
      });
      // The flashcard excerpt stops at the same blocks.
      expect(result?.sourceContext?.excerpt.prelude).toEqual([]);
      expect(result?.sourceContext?.excerpt.source).toEqual(['本文の文']);
    });

    it('reads across line breaks, like the lookup, and keeps them', () => {
      testDiv.innerHTML = '<p>今日は<br>いい天気です。<br>次の文</p>';
      const textNode = testDiv.querySelector('p')!.firstChild as Text;

      const result = getTextAtPoint({ point: getPoint(textNode, 0) });

      expect(result?.text).toBe('今日はいい天気です');
      expect(result?.sourceContext?.sentence).toEqual({
        text: '今日は\nいい天気です。',
        offset: 0,
        truncated: 'none',
      });
      // The flashcard excerpt drops the line breaks.
      expect(result?.sourceContext?.excerpt.prelude).toEqual([]);
      expect(result?.sourceContext?.excerpt.source).toEqual([
        '今日はいい天気です。',
      ]);
    });

    it('keeps the line breaks of a poem', () => {
      testDiv.innerHTML = '<p>古池や<br>蛙飛び込む<br>水の音</p>';
      const textNode = testDiv.querySelector('p')!.childNodes[2] as Text;

      const result = getTextAtPoint({ point: getPoint(textNode, 0) });

      expect(result?.sourceContext?.sentence).toEqual({
        text: '古池や\n蛙飛び込む\n水の音',
        offset: 4,
        truncated: 'none',
      });
      expect(result?.sourceContext?.excerpt.prelude).toEqual(['古池や']);
    });

    it('measures the offset after a line break right before the lookup', () => {
      testDiv.innerHTML = '<p>今日は<br>晴れです。</p>';
      const textNode = testDiv.querySelector('p')!.childNodes[2] as Text;

      const result = getTextAtPoint({ point: getPoint(textNode, 0) });

      expect(result?.text).toBe('晴れです');
      expect(result?.sourceContext?.sentence).toEqual({
        text: '今日は\n晴れです。',
        offset: 4,
        truncated: 'none',
      });
    });

    it('keeps a line break right after the looked-up text', () => {
      testDiv.innerHTML = '<p>前の文。今日は<br>晴れ</p>';
      const textNode = testDiv.querySelector('p')!.firstChild as Text;

      const result = getTextAtPoint({ point: getPoint(textNode, 4) });

      expect(result?.text).toBe('今日は晴れ');
      expect(result?.sourceContext?.sentence).toEqual({
        text: '今日は\n晴れ',
        offset: 0,
        truncated: 'none',
      });
    });

    it('trims a line break at the start of the sentence', () => {
      testDiv.innerHTML = '<p>前の文。<br>今日は晴れです。</p>';
      const textNode = testDiv.querySelector('p')!.childNodes[2] as Text;

      const result = getTextAtPoint({ point: getPoint(textNode, 0) });

      expect(result?.sourceContext?.sentence).toEqual({
        text: '今日は晴れです。',
        offset: 0,
        truncated: 'none',
      });
    });

    it('ignores hidden line breaks', () => {
      testDiv.innerHTML = '<p>今日は<br style="display: none">晴れです。</p>';
      const textNode = testDiv.querySelector('p')!.firstChild as Text;

      const result = getTextAtPoint({ point: getPoint(textNode, 0) });

      expect(result?.sourceContext?.sentence?.text).toBe('今日は晴れです。');
    });

    it('stops at a block element with no text', () => {
      testDiv.innerHTML = '<div>見出し<hr>本文です</div>';
      const textNode = testDiv.querySelector('div')!.childNodes[2] as Text;

      const result = getTextAtPoint({ point: getPoint(textNode, 0) });

      expect(result?.sourceContext?.sentence).toEqual({
        text: '本文です',
        offset: 0,
        truncated: 'none',
      });
    });

    it('stops at an empty block element', () => {
      testDiv.innerHTML = '<div>前の文<div></div>後の文です</div>';
      const textNode = testDiv.querySelector('div')!.childNodes[2] as Text;

      const result = getTextAtPoint({ point: getPoint(textNode, 0) });

      expect(result?.sourceContext?.sentence?.text).toBe('後の文です');
    });

    it('ignores hidden block elements', () => {
      testDiv.innerHTML = '<div>一つの<hr style="display: none">文です</div>';
      const textNode = testDiv.querySelector('div')!.childNodes[2] as Text;

      const result = getTextAtPoint({ point: getPoint(textNode, 0) });

      expect(result?.sourceContext?.sentence?.text).toBe('一つの文です');
    });

    it('stops at a nested block right after the looked-up text', () => {
      testDiv.innerHTML = '本文の文<div>後ろ</div>続き';
      const textNode = testDiv.firstChild as Text;

      const result = getTextAtPoint({ point: getPoint(textNode, 0) });

      expect(result?.sourceContext?.sentence?.text).toBe('本文の文');
    });

    it('stops at a nested list right after the looked-up text', () => {
      testDiv.innerHTML =
        '<ul><li>果物<ul><li>りんご</li></ul>その他</li></ul>';
      const textNode = testDiv.querySelector('li')!.firstChild as Text;

      const result = getTextAtPoint({ point: getPoint(textNode, 0) });

      expect(result?.sourceContext?.sentence?.text).toBe('果物');
    });

    it('stops at newlines in preformatted text', () => {
      testDiv.innerHTML =
        '<div style="white-space: pre-wrap">今日は晴れ\n明日は雨です</div>';
      const textNode = testDiv.querySelector('div')!.firstChild as Text;

      const secondLine = getTextAtPoint({ point: getPoint(textNode, 6) });
      expect(secondLine?.sourceContext?.sentence?.text).toBe('明日は雨です');

      const midSecondLine = getTextAtPoint({ point: getPoint(textNode, 9) });
      expect(midSecondLine?.sourceContext?.sentence).toEqual({
        text: '明日は雨です',
        offset: 3,
        truncated: 'none',
      });
      // The flashcard excerpt stops at the same newline.
      expect(midSecondLine?.sourceContext?.excerpt.prelude).toEqual(['明日は']);

      const firstLine = getTextAtPoint({ point: getPoint(textNode, 0) });
      expect(firstLine?.sourceContext?.sentence?.text).toBe('今日は晴れ');
      expect(firstLine?.sourceContext?.excerpt.source).toEqual(['今日は晴れ']);
    });

    it('keeps a <br> in preformatted text but stops at its newlines', () => {
      testDiv.innerHTML =
        '<div style="white-space: pre-wrap">一行目\n二行目<br>三行目\n四行目</div>';
      const textNode = testDiv.querySelector('div')!.firstChild as Text;

      const result = getTextAtPoint({ point: getPoint(textNode, 4) });

      expect(result?.sourceContext?.sentence).toEqual({
        text: '二行目\n三行目',
        offset: 0,
        truncated: 'none',
      });
    });

    it('ignores newlines that show as spaces', () => {
      testDiv.innerHTML = '<p>今日は\n晴れです</p>';
      const textNode = testDiv.querySelector('p')!.firstChild as Text;

      const result = getTextAtPoint({ point: getPoint(textNode, 4) });

      expect(result?.sourceContext?.sentence?.text).toBe('今日は晴れです');
    });

    it('ignores newlines that show as spaces in a shadow root', () => {
      const host = document.createElement('div');
      testDiv.append(host);
      const shadowRoot = host.attachShadow({ mode: 'open' });
      shadowRoot.innerHTML =
        '\n  <span>今日は</span>\n  <span>晴れです</span>\n';
      const textNode = shadowRoot.querySelectorAll('span')[1]!
        .firstChild as Text;

      const result = getTextAtPoint({ point: getPoint(textNode, 0) });

      expect(result?.sourceContext?.sentence?.text).toBe('今日は 晴れです');
    });

    it('stops at newlines in a textarea', () => {
      testDiv.innerHTML = '<textarea>一行目\n二行目です</textarea>';
      const textAreaNode = testDiv.firstChild as HTMLTextAreaElement;

      makeMonospace(textAreaNode, 20);
      textAreaNode.style.lineHeight = '30px';
      const bbox = textAreaNode.getBoundingClientRect();
      // The middle of the first character on the second line
      const point = { x: bbox.left + 10, y: bbox.top + 45 };

      const result = getTextAtPoint({ point });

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
        // `position: absolute` makes each span compute to `display: block`.
        const chars = ['一', '生', '懸', '命', '、'];
        testDiv.innerHTML = `<div class="textLayer" style="position: relative; font: 16px monospace">${chars
          .map(
            (char, i) =>
              `<span style="position: absolute; top: ${i * 1.5}em" role="presentation">${char}</span><br${role}>`
          )
          .join('')}</div>`;
        const textNode = testDiv.querySelector('span')!.firstChild as Text;

        const result = getTextAtPoint({ point: getPoint(textNode, 0) });

        expect(result?.text).toBe('一生懸命');
        // Each <br> here is in flow, so it shows as a line break.
        expect(result?.sourceContext?.sentence).toEqual({
          text: '一\n生\n懸\n命\n、',
          offset: 0,
          truncated: 'none',
        });
        expect(result?.sourceContext?.excerpt.source).toEqual(['一生懸命、']);
      }
    );

    it('reads ruby base text and measures the offset within it', () => {
      testDiv.innerHTML =
        '<p>前の文。今日は<ruby>漢字<rp>(</rp><rt>かんじ</rt><rp>)</rp></ruby>を勉強する。次の文。</p>';
      const baseTextNode = testDiv.querySelector('ruby')!.firstChild as Text;
      const afterRubyTextNode = testDiv.querySelector('p')!.lastChild as Text;

      const inBase = getTextAtPoint({ point: getPoint(baseTextNode, 1) });
      expect(inBase?.sourceContext?.sentence).toEqual({
        text: '今日は漢字を勉強する。',
        offset: 4,
        truncated: 'none',
      });

      const afterRuby = getTextAtPoint({
        point: getPoint(afterRubyTextNode, 0),
      });
      expect(afterRuby?.sourceContext?.sentence).toEqual({
        text: '今日は漢字を勉強する。',
        offset: 5,
        truncated: 'none',
      });
    });

    it('reads ruby base text when looking up a transcription', () => {
      testDiv.innerHTML =
        '<p>今日は<ruby>漢字<rp>(</rp><rt>かんじ</rt><rp>)</rp></ruby>を勉強する。</p>';
      const textNode = testDiv.querySelector('rt')!.firstChild as Text;

      const result = getTextAtPoint({ point: getPoint(textNode, 2) });

      expect(result?.text).toBe('じを勉強する');
      expect(result?.sourceContext?.sentence).toEqual({
        text: '今日は漢字を勉強する。',
        offset: 3,
        truncated: 'none',
      });
    });

    it('reads ruby base text when an <rt> comes before its base', () => {
      testDiv.innerHTML = '<p>これは<ruby><rt>かんじ</rt>漢字</ruby>です。</p>';
      const textNode = testDiv.querySelector('rt')!.firstChild as Text;

      const result = getTextAtPoint({ point: getPoint(textNode, 1) });

      expect(result?.text).toBe('んじです');
      expect(result?.sourceContext?.sentence).toEqual({
        text: 'これは漢字です。',
        offset: 3,
        truncated: 'none',
      });
    });

    it('points at the base span of the looked-up <rt>', () => {
      testDiv.innerHTML =
        '<p>これは<ruby>振<rt>ふ</rt>り<rt></rt>仮<rt>が</rt>名<rt>な</rt></ruby>です。</p>';
      const textNode = testDiv.querySelectorAll('rt')[2].firstChild as Text;

      const result = getTextAtPoint({ point: getPoint(textNode, 0) });

      expect(result?.text).toBe('がなです');
      expect(result?.sourceContext?.sentence).toEqual({
        text: 'これは振り仮名です。',
        offset: 5,
        truncated: 'none',
      });
    });

    it('points at the start of the ruby base when the <rt> pairing is off', () => {
      // Each <rt> comes before its base span here, so we can't pair が with 仮.
      testDiv.innerHTML =
        '<p>これは<ruby><rt>ふ</rt>振<rt>が</rt>仮</ruby>です。</p>';
      const textNode = testDiv.querySelectorAll('rt')[1].firstChild as Text;

      const result = getTextAtPoint({ point: getPoint(textNode, 0) });

      expect(result?.sourceContext?.sentence).toEqual({
        text: 'これは振仮です。',
        offset: 3,
        truncated: 'none',
      });
    });

    it('points at the start of the ruby base for an <rt> without a base span', () => {
      testDiv.innerHTML =
        '<p>これは<ruby>駆<rt>か</rt><rt>け</rt>込<rt>こ</rt>み</ruby>です。</p>';
      const rtNodes = testDiv.querySelectorAll('rt');

      const withoutBase = getTextAtPoint({
        point: getPoint(rtNodes[1].firstChild!, 0),
      });
      expect(withoutBase?.sourceContext?.sentence).toEqual({
        text: 'これは駆込みです。',
        offset: 3,
        truncated: 'none',
      });

      // A later <rt> with its own base span still pairs with it.
      const afterEmptyBase = getTextAtPoint({
        point: getPoint(rtNodes[2].firstChild!, 0),
      });
      expect(afterEmptyBase?.sourceContext?.sentence).toEqual({
        text: 'これは駆込みです。',
        offset: 4,
        truncated: 'none',
      });
    });

    it('points at the base text for an <rt> lookup after a line break', () => {
      testDiv.innerHTML =
        '<p>今日は<br><ruby>漢字<rt>かんじ</rt></ruby>です。</p>';
      const textNode = testDiv.querySelector('rt')!.firstChild as Text;

      const result = getTextAtPoint({ point: getPoint(textNode, 0) });

      expect(result?.sourceContext?.sentence).toEqual({
        text: '今日は\n漢字です。',
        offset: 4,
        truncated: 'none',
      });
    });

    it('keeps base text without an <rt> when looking up a transcription', () => {
      testDiv.innerHTML =
        '<p>注意：<ruby>駆<rt>か</rt>け<rt></rt>込<rt>こ</rt>み</ruby><ruby>乗車<rt>じょうしゃ</rt></ruby>はキケンです。</p>';
      const textNode = testDiv.querySelectorAll('rt')[3].firstChild as Text;

      const result = getTextAtPoint({ point: getPoint(textNode, 0) });

      expect(result?.text).toBe('じょうしゃはキケンです');
      expect(result?.sourceContext?.sentence).toEqual({
        text: '注意：駆け込み乗車はキケンです。',
        offset: 7,
        truncated: 'none',
      });
    });
  });
});

function getPoint(node: Node, start: number) {
  const max =
    node.nodeType === Node.TEXT_NODE ? (node as Text).data.length : Infinity;

  const range = new Range();
  range.setStart(node, Math.min(start, max));
  range.setEnd(node, Math.min(start + 1, max));
  const bbox = range.getBoundingClientRect();

  return { x: bbox.left + bbox.width / 2, y: bbox.top + bbox.height / 2 };
}

function sourceContext(
  prelude: Array<string | SourceRuby>,
  source: Array<string | SourceRuby>,
  sourceOffset: number = 0,
  inTranscription?: boolean
) {
  return {
    inTranscription,
    excerpt: { prelude, source, sourceOffset },
    // The sentence tests check this.
    sentence: expect.any(Object),
  };
}
