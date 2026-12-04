import { describe, expect, it } from 'vitest';

import {
  MAX_SOURCE_SENTENCE_LENGTH,
  SOURCE_CONTEXT_BREAK,
  buildSourceContext,
} from './source-context';

describe('buildSourceContext', () => {
  describe('flashcard context', () => {
    it('keeps trimming prelude and source to the nearest clause', () => {
      const result = buildSourceContext(
        {
          prelude: [
            '前の文です。彼は',
            SOURCE_CONTEXT_BREAK,
            '「行こう。」と言った、',
            { base: ['今日'], transcription: ['きょう'] },
            'は',
          ],
          source: ['晴れです！明日は雨。'],
          sourceOffset: 0,
        },
        2
      );

      expect(result.prelude).toEqual([
        '」と言った、',
        { base: ['今日'], transcription: ['きょう'] },
        'は',
      ]);
      expect(result.source).toEqual(['晴れです！']);
      expect(result.sourceOffset).toBe(0);
    });

    it('merges the strings either side of a break', () => {
      const result = buildSourceContext(
        {
          prelude: ['見出し', SOURCE_CONTEXT_BREAK, '段落'],
          source: ['本文'],
          sourceOffset: 0,
        },
        2
      );

      expect(result.prelude).toEqual(['見出し段落']);
    });
  });

  describe('sentence', () => {
    it('spans the whole sentence across clauses and ruby', () => {
      const result = buildSourceContext(
        {
          prelude: [
            '前の文です。彼は「行こう。」と言った、',
            { base: ['今日'], transcription: ['きょう'] },
            'は',
          ],
          source: ['晴れです！明日は雨。'],
          sourceOffset: 0,
        },
        2
      );

      expect(result.sentence).toEqual({
        text: '彼は「行こう。」と言った、今日は晴れです！',
        offset: 16,
        truncated: 'none',
      });
    });

    it.each([
      ['。', '雨です。晴れです。', '晴れです。'],
      ['halfwidth ｡', '雨です｡晴れです｡', '晴れです｡'],
      ['！？ together', '本当！？晴れです', '晴れです'],
      ['ASCII ! and ?', '本当!?晴れです?', '晴れです?'],
      ['fullwidth ．', '雨です．晴れです．', '晴れです．'],
      ['‼', '雨‼晴れです', '晴れです'],
    ])('ends a sentence at %s', (_, text, expected) => {
      const sourceOffset = text.indexOf('晴');
      const result = buildSourceContext(
        { prelude: [], source: [text], sourceOffset },
        2
      );

      expect(result.sentence).toEqual({
        text: expected,
        offset: 0,
        truncated: 'none',
      });
    });

    it('includes closing quotes and brackets after a terminator', () => {
      const result = buildSourceContext(
        {
          prelude: ['「もう帰る。」『'],
          source: ['本当？』（笑）次の文。'],
          sourceOffset: 0,
        },
        2
      );

      expect(result.sentence).toEqual({
        text: '『本当？』',
        offset: 1,
        truncated: 'none',
      });
    });

    it('continues past a quotation followed by と or って', () => {
      const result = buildSourceContext(
        {
          prelude: ['「行こう。」と彼は言い、「うん！」って'],
          source: ['答えた。'],
          sourceOffset: 0,
        },
        2
      );

      expect(result.sentence).toEqual({
        text: '「行こう。」と彼は言い、「うん！」って答えた。',
        offset: 19,
        truncated: 'none',
      });
    });

    it('does not end a sentence at a full stop inside numbers or URLs', () => {
      const result = buildSourceContext(
        {
          prelude: ['He said hi. 円周率は3.14で、example.comにも'],
          source: ['載っている。'],
          sourceOffset: 0,
        },
        2
      );

      expect(result.sentence).toEqual({
        text: '円周率は3.14で、example.comにも載っている。',
        offset: 23,
        truncated: 'none',
      });
    });

    it('stops at breaks', () => {
      const result = buildSourceContext(
        {
          prelude: ['一行目', SOURCE_CONTEXT_BREAK, '二行目の'],
          source: ['文', SOURCE_CONTEXT_BREAK, '三行目'],
          sourceOffset: 0,
        },
        1
      );

      expect(result.sentence).toEqual({
        text: '二行目の文',
        offset: 4,
        truncated: 'none',
      });
    });

    it('measures the offset within ruby base text', () => {
      const result = buildSourceContext(
        {
          prelude: ['今日は'],
          source: [
            { base: ['漢', '字'], transcription: ['かん', 'じ'] },
            'を学ぶ。',
          ],
          sourceOffset: 1,
        },
        1
      );

      expect(result.sentence).toEqual({
        text: '今日は漢字を学ぶ。',
        offset: 4,
        truncated: 'none',
      });
    });

    it('reads ruby transcriptions when looking up a transcription', () => {
      const result = buildSourceContext(
        {
          prelude: ['今日は'],
          source: [
            { base: ['漢', '字'], transcription: ['かん', 'じ'] },
            'を学ぶ。',
          ],
          sourceOffset: 2,
          inTranscription: true,
        },
        1
      );

      expect(result.sentence).toEqual({
        text: '今日はかんじを学ぶ。',
        offset: 5,
        truncated: 'none',
      });
    });

    it('trims surrounding whitespace', () => {
      const result = buildSourceContext(
        { prelude: ['Hello.  '], source: ['日本語です。  '], sourceOffset: 0 },
        3
      );

      expect(result.sentence).toEqual({
        text: '日本語です。',
        offset: 0,
        truncated: 'none',
      });
    });

    it('cuts both sides when the word is in the middle of a long sentence', () => {
      const result = buildSourceContext(
        {
          prelude: [
            '前の文。' + 'あ'.repeat(MAX_SOURCE_SENTENCE_LENGTH / 2 + 100),
          ],
          source: [
            '単語' + 'い'.repeat(MAX_SOURCE_SENTENCE_LENGTH / 2 + 100) + '。',
          ],
          sourceOffset: 0,
        },
        2
      );

      expect(result.sentence).toEqual({
        text:
          'あ'.repeat(MAX_SOURCE_SENTENCE_LENGTH / 2) +
          '単語' +
          'い'.repeat(MAX_SOURCE_SENTENCE_LENGTH / 2 - 2),
        offset: MAX_SOURCE_SENTENCE_LENGTH / 2,
        truncated: 'both',
      });
    });

    it('cuts the start when the word is near the end of a long sentence', () => {
      // The sentence is longer than the cap, and its end is less than half the
      // cap after the word. So the result keeps all of the end and cuts the
      // start.
      const after = MAX_SOURCE_SENTENCE_LENGTH / 4;
      const before = MAX_SOURCE_SENTENCE_LENGTH - after - '単語。'.length;
      const result = buildSourceContext(
        {
          prelude: [
            '前の文。' + 'あ'.repeat(MAX_SOURCE_SENTENCE_LENGTH - after / 2),
          ],
          source: ['単語' + 'い'.repeat(after) + '。次の文。'],
          sourceOffset: 0,
        },
        2
      );

      expect(result.sentence).toEqual({
        text: 'あ'.repeat(before) + '単語' + 'い'.repeat(after) + '。',
        offset: before,
        truncated: 'start',
      });
    });

    it('cuts the end when the sentence starts just before the word', () => {
      const result = buildSourceContext(
        {
          prelude: ['前の文。あ'],
          source: ['単語' + 'い'.repeat(MAX_SOURCE_SENTENCE_LENGTH + 100)],
          sourceOffset: 0,
        },
        2
      );

      expect(result.sentence.text).toHaveLength(MAX_SOURCE_SENTENCE_LENGTH);
      expect(result.sentence.text.startsWith('あ単語')).toBe(true);
      expect(result.sentence.offset).toBe(1);
      expect(result.sentence.truncated).toBe('end');
    });

    it('is not truncated when a sentence exactly fits the cap', () => {
      const sentence = '単' + 'い'.repeat(MAX_SOURCE_SENTENCE_LENGTH - 1);
      const result = buildSourceContext(
        {
          prelude: ['前の文。'],
          source: [sentence, SOURCE_CONTEXT_BREAK, '次の行'],
          sourceOffset: 0,
        },
        1
      );

      expect(result.sentence).toEqual({
        text: sentence,
        offset: 0,
        truncated: 'none',
      });
    });

    it('cuts the end when a sentence starting at the word runs one past the cap', () => {
      const sentence = '単' + 'い'.repeat(MAX_SOURCE_SENTENCE_LENGTH);
      const result = buildSourceContext(
        { prelude: ['前の文。'], source: [sentence], sourceOffset: 0 },
        1
      );

      expect(result.sentence).toEqual({
        text: sentence.slice(0, MAX_SOURCE_SENTENCE_LENGTH),
        offset: 0,
        truncated: 'end',
      });
    });

    it('does not split a surrogate pair when cutting', () => {
      // 𠮷 is two UTF-16 code units, so each 𠮷 starts at an even index. The あ
      // at the end of the prelude puts the word at an odd index. The result
      // keeps half the cap on each side of the word, and half the cap is even.
      // So without the surrogate check, both cuts would land inside a 𠮷.
      const result = buildSourceContext(
        {
          prelude: ['𠮷'.repeat(MAX_SOURCE_SENTENCE_LENGTH) + 'あ'],
          source: ['単' + '𠮷'.repeat(MAX_SOURCE_SENTENCE_LENGTH)],
          sourceOffset: 0,
        },
        1
      );

      const { text, offset } = result.sentence;
      expect(text.codePointAt(0)).toBe('𠮷'.codePointAt(0));
      expect(text.codePointAt(text.length - 2)).toBe('𠮷'.codePointAt(0));
      expect(text.slice(offset, offset + 1)).toBe('単');
      expect(result.sentence.truncated).toBe('both');
    });

    it('does not split a surrogate pair when the scan range cuts the end', () => {
      // The sentence starts at the word, so the scan range ends exactly a cap
      // after it, between the two halves of the 𠮷. That keeps exactly a cap's
      // worth of text, so the window never runs.
      const result = buildSourceContext(
        {
          prelude: ['前の文。'],
          source: [
            '単' +
              'い'.repeat(MAX_SOURCE_SENTENCE_LENGTH - 2) +
              '𠮷' +
              'いいい',
          ],
          sourceOffset: 0,
        },
        1
      );

      expect(result.sentence).toEqual({
        text: '単' + 'い'.repeat(MAX_SOURCE_SENTENCE_LENGTH - 2),
        offset: 0,
        truncated: 'end',
      });
      expect(() => encodeURIComponent(result.sentence.text)).not.toThrow();
    });

    it('ignores a full-width indent when checking the cap', () => {
      // Without the U+3000 indent, the sentence is exactly the cap long.
      const before = MAX_SOURCE_SENTENCE_LENGTH / 2;
      const after = MAX_SOURCE_SENTENCE_LENGTH - before - '単。'.length;
      const result = buildSourceContext(
        {
          prelude: [
            '前の文。',
            SOURCE_CONTEXT_BREAK,
            '　' + 'あ'.repeat(before),
          ],
          source: ['単' + 'い'.repeat(after) + '。'],
          sourceOffset: 0,
        },
        1
      );

      expect(result.sentence).toEqual({
        text: 'あ'.repeat(before) + '単' + 'い'.repeat(after) + '。',
        offset: before,
        truncated: 'none',
      });
    });

    it('ignores trailing whitespace when checking the cap', () => {
      // Without the trailing spaces, the sentence is exactly the cap long.
      const before = MAX_SOURCE_SENTENCE_LENGTH / 2;
      const after = MAX_SOURCE_SENTENCE_LENGTH - before - '単'.length;
      const result = buildSourceContext(
        {
          prelude: ['前の文。', SOURCE_CONTEXT_BREAK, 'あ'.repeat(before)],
          source: [
            '単' + 'い'.repeat(after) + '  ',
            SOURCE_CONTEXT_BREAK,
            '次の行',
          ],
          sourceOffset: 0,
        },
        1
      );

      expect(result.sentence).toEqual({
        text: 'あ'.repeat(before) + '単' + 'い'.repeat(after),
        offset: before,
        truncated: 'none',
      });
    });

    it('does not flag the start when only an indent goes over the cap', () => {
      // The word is near the end, so a cut would land on the start side.
      const before = MAX_SOURCE_SENTENCE_LENGTH - '単語。'.length;
      const result = buildSourceContext(
        {
          prelude: [
            '前の文。',
            SOURCE_CONTEXT_BREAK,
            '　' + 'あ'.repeat(before),
          ],
          source: ['単語。'],
          sourceOffset: 0,
        },
        2
      );

      expect(result.sentence).toEqual({
        text: 'あ'.repeat(before) + '単語。',
        offset: before,
        truncated: 'none',
      });
    });

    it('flags the start when trimming makes a cut sentence fit', () => {
      // The scan range starts on the space, so trimming it brings the sentence
      // under the cap and the window never runs.
      const result = buildSourceContext(
        {
          prelude: [
            '前の文。' +
              'あ'.repeat(10) +
              ' ' +
              'い'.repeat(MAX_SOURCE_SENTENCE_LENGTH - 1),
          ],
          source: ['単', SOURCE_CONTEXT_BREAK, '次'],
          sourceOffset: 0,
        },
        1
      );

      expect(result.sentence).toEqual({
        text: 'い'.repeat(MAX_SOURCE_SENTENCE_LENGTH - 1) + '単',
        offset: MAX_SOURCE_SENTENCE_LENGTH - 1,
        truncated: 'start',
      });
    });
  });
});
