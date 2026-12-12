import { describe, expect, it } from 'vitest';

import { SOURCE_BREAK, buildSourceContext } from './source-context';

describe('buildSourceContext', () => {
  describe('flashcard context', () => {
    it('keeps trimming prelude and source to the nearest clause', () => {
      const result = buildSourceContext(
        {
          prelude: [
            '前の文です。彼は',
            SOURCE_BREAK,
            '「行こう。」と言った、',
            { base: ['今日'], transcription: ['きょう'] },
            'は',
          ],
          source: ['晴れです！明日は雨。'],
          sourceOffset: 0,
        },
        2
      );

      expect(result.excerpt.prelude).toEqual([
        '」と言った、',
        { base: ['今日'], transcription: ['きょう'] },
        'は',
      ]);
      expect(result.excerpt.source).toEqual(['晴れです！']);
      expect(result.excerpt.sourceOffset).toBe(0);
    });

    it('stops at break markers', () => {
      const result = buildSourceContext(
        {
          prelude: ['見出し', SOURCE_BREAK, '段落の'],
          source: ['本文', SOURCE_BREAK, '次の行'],
          sourceOffset: 0,
        },
        2
      );

      expect(result.excerpt.prelude).toEqual(['段落の']);
      expect(result.excerpt.source).toEqual(['本文']);
    });
  });

  describe('sentence', () => {
    it('flattens ruby to its base text', () => {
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

    it('stops at break markers', () => {
      const result = buildSourceContext(
        {
          prelude: ['一行目', SOURCE_BREAK, '二行目の'],
          source: ['文', SOURCE_BREAK, '三行目'],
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
  });
});
