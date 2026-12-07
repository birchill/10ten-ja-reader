import { describe, expect, it } from 'vitest';

import { buildSourceContext } from './source-context';

describe('buildSourceContext', () => {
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
