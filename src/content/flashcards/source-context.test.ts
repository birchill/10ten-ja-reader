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
      const result = buildSourceContext(
        {
          prelude: ['前の文。' + 'あ'.repeat(MAX_SOURCE_SENTENCE_LENGTH - 100)],
          source: ['単語' + 'い'.repeat(200) + '。次の文。'],
          sourceOffset: 0,
        },
        2
      );

      expect(result.sentence).toEqual({
        text:
          'あ'.repeat(MAX_SOURCE_SENTENCE_LENGTH - 203) +
          '単語' +
          'い'.repeat(200) +
          '。',
        offset: MAX_SOURCE_SENTENCE_LENGTH - 203,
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
      // 𠮷 is two UTF-16 code units. The trailing あ puts the word at an odd
      // index, so the window starts on the second half of a 𠮷 and ends on the
      // first half of one.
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
  });
});
