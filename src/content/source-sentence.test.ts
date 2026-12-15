import { describe, expect, it } from 'vitest';

import { MAX_SOURCE_SENTENCE_LENGTH, extractSentence } from './source-sentence';

describe('extractSentence', () => {
  it.each([
    ['。', '雨です。晴れです。', '晴れです。'],
    ['！？ together', '本当！？晴れです', '晴れです'],
    ['ASCII ! and ?', '本当!?晴れです?', '晴れです?'],
  ])('ends a sentence at %s', (_, text, expected) => {
    expect(extractSentence(text, text.indexOf('晴'))).toEqual({
      text: expected,
      offset: 0,
      truncated: 'none',
    });
  });

  it('includes closing quotes and brackets after a terminator', () => {
    const text = '雨だ。（本当？）次の文。';

    expect(extractSentence(text, text.indexOf('本'))).toEqual({
      text: '（本当？）',
      offset: 1,
      truncated: 'none',
    });
  });

  it('puts a lookup that starts inside an ending in the sentence it ends', () => {
    const text = '（行こう。）次の文。';

    expect(extractSentence(text, text.indexOf('）'))).toEqual({
      text: '（行こう。）',
      offset: 5,
      truncated: 'none',
    });
  });

  it('continues past a quotation followed by と or って', () => {
    const text = '“行こう。”と彼は言い、“うん！”って答えた。';

    expect(extractSentence(text, text.indexOf('答'))).toEqual({
      text,
      offset: text.indexOf('答'),
      truncated: 'none',
    });
  });

  it.each(['雨', '寒', '言'])(
    'ignores endings inside a 「」 quote, from %s',
    (lookup) => {
      const text = '「雨だ。寒い。帰ろう。」と言った。';

      expect(extractSentence(text, text.indexOf(lookup))).toEqual({
        text,
        offset: text.indexOf(lookup),
        truncated: 'none',
      });
    }
  );

  it('keeps a quote with several endings in the sentence before it', () => {
    const text = '彼は「すごい！最高！」と言った。';

    expect(extractSentence(text, 0)).toEqual({
      text,
      offset: 0,
      truncated: 'none',
    });
  });

  it('ignores endings inside 『』 nested in 「」', () => {
    const text = '「彼は『行く！』と言った！」と聞いた。次の文。';

    expect(extractSentence(text, text.indexOf('行'))).toEqual({
      text: '「彼は『行く！』と言った！」と聞いた。',
      offset: 4,
      truncated: 'none',
    });
  });

  it('ignores a stray closing quote', () => {
    const text = '前の文」。「雨だ。」と言った。';

    expect(extractSentence(text, text.indexOf('言'))).toEqual({
      text: '「雨だ。」と言った。',
      offset: 6,
      truncated: 'none',
    });
  });

  it('stops an unclosed quote at a break', () => {
    const [text, breaks] = joinWithBreaks('「雨だ。寒い', '次の行。');

    expect(extractSentence(text, text.indexOf('寒'), breaks)).toEqual({
      text: '「雨だ。寒い',
      offset: 4,
      truncated: 'none',
    });
    expect(extractSentence(text, text.indexOf('次'), breaks)).toEqual({
      text: '次の行。',
      offset: 0,
      truncated: 'none',
    });
  });

  it('does not end a sentence at a full stop inside numbers or URLs', () => {
    const text = 'He said hi. 円周率は3.14で、example.comにも載っている。';

    expect(extractSentence(text, text.indexOf('載'))).toEqual({
      text: '円周率は3.14で、example.comにも載っている。',
      offset: 23,
      truncated: 'none',
    });
  });

  it.each(['それは……その、違うの。', '待って...行かないで。'])(
    'does not end a sentence at an ellipsis: %s',
    (text) => {
      expect(extractSentence(text, text.length - 3)).toEqual({
        text,
        offset: text.length - 3,
        truncated: 'none',
      });
    }
  );

  it('does not end a sentence at a ? inside a URL', () => {
    const text = 'https://example.com/?q=日本 を見て';

    expect(extractSentence(text, text.indexOf('見'))).toEqual({
      text,
      offset: text.indexOf('見'),
      truncated: 'none',
    });
  });

  it('stops at breaks', () => {
    const [text, breaks] = joinWithBreaks('一行目', '二行目の文', '三行目');

    expect(extractSentence(text, text.indexOf('文'), breaks)).toEqual({
      text: '二行目の文',
      offset: 4,
      truncated: 'none',
    });
  });

  it('starts at a break right before the looked-up text', () => {
    const [text, breaks] = joinWithBreaks('前の行', '今日は晴れ');

    expect(extractSentence(text, text.indexOf('今'), breaks)).toEqual({
      text: '今日は晴れ',
      offset: 0,
      truncated: 'none',
    });
  });

  it('keeps line breaks in the sentence', () => {
    const text = '前の文。\n古池や\n蛙飛び込む\n水の音。\n次の文';

    expect(extractSentence(text, text.indexOf('蛙'))).toEqual({
      text: '古池や\n蛙飛び込む\n水の音。',
      offset: 4,
      truncated: 'none',
    });
  });

  it('counts line breaks towards the cap', () => {
    const half = MAX_SOURCE_SENTENCE_LENGTH / 2;
    const text = 'あ\n'.repeat(half) + '単' + '\nい'.repeat(half) + '。';

    // Each '\n' is one code unit. The end of the cut lands after a '\n',
    // which we trim.
    expect(extractSentence(text, text.indexOf('単'))).toEqual({
      text: 'あ\n'.repeat(half / 2) + '単' + '\nい'.repeat(half / 2 - 1),
      offset: half,
      truncated: 'both',
    });
  });

  it('cuts both sides when the lookup is in the middle of a long sentence', () => {
    const text =
      '前の文。' +
      'あ'.repeat(MAX_SOURCE_SENTENCE_LENGTH / 2 + 100) +
      '単語' +
      'い'.repeat(MAX_SOURCE_SENTENCE_LENGTH / 2 + 100) +
      '。';

    expect(extractSentence(text, text.indexOf('単'))).toEqual({
      text:
        'あ'.repeat(MAX_SOURCE_SENTENCE_LENGTH / 2) +
        '単語' +
        'い'.repeat(MAX_SOURCE_SENTENCE_LENGTH / 2 - 2),
      offset: MAX_SOURCE_SENTENCE_LENGTH / 2,
      truncated: 'both',
    });
  });

  it('cuts the start when the lookup is near the end of a long sentence', () => {
    // The sentence is longer than the cap, and its end is less than half the
    // cap after the lookup. So the result keeps all of the end and cuts the
    // start.
    const after = MAX_SOURCE_SENTENCE_LENGTH / 4;
    const before = MAX_SOURCE_SENTENCE_LENGTH - after - '単語。'.length;
    const text =
      '前の文。' +
      'あ'.repeat(MAX_SOURCE_SENTENCE_LENGTH - after / 2) +
      '単語' +
      'い'.repeat(after) +
      '。次の文。';

    expect(extractSentence(text, text.indexOf('単'))).toEqual({
      text: 'あ'.repeat(before) + '単語' + 'い'.repeat(after) + '。',
      offset: before,
      truncated: 'start',
    });
  });

  it('cuts the end when a sentence starting at the lookup runs one past the cap', () => {
    const sentence = '単' + 'い'.repeat(MAX_SOURCE_SENTENCE_LENGTH);
    const text = '前の文。' + sentence;

    expect(extractSentence(text, text.indexOf('単'))).toEqual({
      text: sentence.slice(0, MAX_SOURCE_SENTENCE_LENGTH),
      offset: 0,
      truncated: 'end',
    });
  });

  it('does not split a surrogate pair when cutting', () => {
    // 𠮷 is two UTF-16 code units, so each 𠮷 starts at an even index. The あ
    // before 単 puts the lookup at an odd index. The result keeps half the cap
    // on each side of the lookup, and half the cap is even. So without the
    // surrogate check, both cuts would land inside a 𠮷.
    const text =
      '𠮷'.repeat(MAX_SOURCE_SENTENCE_LENGTH) +
      'あ単' +
      '𠮷'.repeat(MAX_SOURCE_SENTENCE_LENGTH);

    const sentence = extractSentence(text, text.indexOf('単'));

    const { text: sentenceText, offset } = sentence;
    expect(sentenceText.codePointAt(0)).toBe('𠮷'.codePointAt(0));
    expect(sentenceText.codePointAt(sentenceText.length - 2)).toBe(
      '𠮷'.codePointAt(0)
    );
    expect(sentenceText.slice(offset, offset + 1)).toBe('単');
    expect(sentence.truncated).toBe('both');
  });

  it('trims whitespace where a cut lands', () => {
    // The lookup is far enough from both ends of the sentence that the cut
    // keeps exactly half the cap before it. That cut lands on the space.
    const half = MAX_SOURCE_SENTENCE_LENGTH / 2;
    const text =
      '前の文。' +
      'あ'.repeat(10) +
      ' ' +
      'い'.repeat(half - 1) +
      '単' +
      'う'.repeat(MAX_SOURCE_SENTENCE_LENGTH) +
      '。';

    expect(extractSentence(text, text.indexOf('単'))).toEqual({
      text: 'い'.repeat(half - 1) + '単' + 'う'.repeat(half - 1),
      offset: half - 1,
      truncated: 'both',
    });
  });

  it('ignores a full-width indent when checking the cap', () => {
    // Without the U+3000 indent, the sentence is exactly the cap long.
    const before = MAX_SOURCE_SENTENCE_LENGTH / 2;
    const after = MAX_SOURCE_SENTENCE_LENGTH - before - '単。'.length;
    const [text, breaks] = joinWithBreaks(
      '前の文。',
      '　' + 'あ'.repeat(before) + '単' + 'い'.repeat(after) + '。'
    );

    expect(extractSentence(text, text.indexOf('単'), breaks)).toEqual({
      text: 'あ'.repeat(before) + '単' + 'い'.repeat(after) + '。',
      offset: before,
      truncated: 'none',
    });
  });

  it('ignores trailing whitespace when checking the cap', () => {
    // Without the trailing spaces, the sentence is exactly the cap long.
    const before = MAX_SOURCE_SENTENCE_LENGTH / 2;
    const after = MAX_SOURCE_SENTENCE_LENGTH - before - '単'.length;
    const [text, breaks] = joinWithBreaks(
      '前の文。',
      'あ'.repeat(before) + '単' + 'い'.repeat(after) + '  ',
      '次の行'
    );

    expect(extractSentence(text, text.indexOf('単'), breaks)).toEqual({
      text: 'あ'.repeat(before) + '単' + 'い'.repeat(after),
      offset: before,
      truncated: 'none',
    });
  });
});

// Joins `lines` into one text with a break between each, as for block
// boundaries.
function joinWithBreaks(
  ...lines: Array<string>
): [text: string, breaks: Array<number>] {
  let text = '';
  const breaks: Array<number> = [];

  for (const [i, line] of lines.entries()) {
    if (i > 0) {
      breaks.push(text.length);
    }
    text += line;
  }

  return [text, breaks];
}
