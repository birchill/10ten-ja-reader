import { describe, expect, it } from 'vitest';

import {
  MAX_SOURCE_CONTEXT_PRELUDE_LENGTH,
  type RawSourceContext,
  type SourceRuby,
  buildSourceContext,
} from './source-context';

describe('buildSourceContext', () => {
  describe('excerpt', () => {
    it('keeps a quoted sentence before the lookup', () => {
      const text =
        '前の文です。彼は「行こう。」と言った、今日は晴れです！明日は雨。';
      const context = buildSourceContext(
        contextAround(text, text.indexOf('晴れ')),
        '晴れ'.length
      );

      expect(context.excerpt).toEqual({
        prelude: ['彼は「行こう。」と言った、今日は'],
        source: ['晴れです！'],
        sourceOffset: 0,
      });
      expect(context.sentence).toEqual({
        text: '彼は「行こう。」と言った、今日は晴れです！',
        offset: 16,
        truncated: 'none',
      });
    });

    it('keeps a closing quote followed by と', () => {
      const text = '“行こう。”と言った、今日は晴れです。明日は雨。';
      const context = buildSourceContext(
        contextAround(text, text.indexOf('晴れ')),
        '晴れ'.length
      );

      expect(context.excerpt).toEqual({
        prelude: ['“行こう。”と言った、今日は'],
        source: ['晴れです。'],
        sourceOffset: 0,
      });
    });

    it('keeps a closing quote followed by って', () => {
      const text = '“行こう。”って言った、今日は晴れです。明日は雨。';
      const context = buildSourceContext(
        contextAround(text, text.indexOf('晴れ')),
        '晴れ'.length
      );

      expect(context.excerpt).toEqual({
        prelude: ['“行こう。”って言った、今日は'],
        source: ['晴れです。'],
        sourceOffset: 0,
      });
    });

    it('keeps a looked-up ruby with no base text', () => {
      // <p>これは<ruby><img><rt>かんじ</rt></ruby>です。</p>
      const ruby: SourceRuby = { base: [''], transcription: ['かんじ'] };
      const context = buildSourceContext(
        {
          prelude: ['これは'],
          source: [ruby, 'です。'],
          sourceOffset: 0,
          inTranscription: true,
          baseOffset: 0,
        },
        'かんじ'.length
      );

      expect(context.excerpt).toEqual({
        prelude: ['これは'],
        source: [ruby, 'です。'],
        sourceOffset: 0,
      });
      expect(context.sentence).toEqual({
        text: 'これはです。',
        offset: 3,
        truncated: 'none',
      });
    });

    it('keeps a looked-up ruby with no base text when it is the only source part', () => {
      // <p>これは<ruby><img><rt>かんじ</rt></ruby></p>, looking up んじ.
      const ruby: SourceRuby = { base: [''], transcription: ['かんじ'] };
      const context = buildSourceContext(
        {
          prelude: ['これは'],
          source: [ruby],
          sourceOffset: 1,
          inTranscription: true,
          baseOffset: 0,
        },
        'んじ'.length
      );

      expect(context.excerpt).toEqual({
        prelude: ['これは'],
        source: [ruby],
        sourceOffset: 1,
      });
      expect(context.sentence).toEqual({
        text: 'これは',
        offset: 3,
        truncated: 'none',
      });
    });

    it('ignores endings inside 『』 nested in 「」', () => {
      const text = '「彼は『行く！』と言った！」と聞いた。今日は晴れです。';
      const context = buildSourceContext(
        contextAround(text, text.indexOf('聞')),
        '聞'.length
      );

      expect(context.excerpt).toEqual({
        prelude: ['「彼は『行く！』と言った！」と'],
        source: ['聞いた。'],
        sourceOffset: 0,
      });
    });

    it('keeps ruby in the prelude and source', () => {
      const ruby: SourceRuby = { base: ['今日'], transcription: ['きょう'] };
      const context = buildSourceContext(
        {
          prelude: ['前の文です。彼は「行こう。」と言った、', ruby, 'は'],
          source: ['晴れです！明日は雨。'],
          sourceOffset: 0,
          baseOffset: 0,
        },
        '晴れ'.length
      );

      expect(context.excerpt).toEqual({
        prelude: ['彼は「行こう。」と言った、', ruby, 'は'],
        source: ['晴れです！'],
        sourceOffset: 0,
      });
    });

    it('includes a closing bracket in the sentence ending', () => {
      const text = '前の文。（本当？）明日は晴れです。';
      const context = buildSourceContext(
        contextAround(text, text.indexOf('本当')),
        '本当'.length
      );

      expect(context.excerpt).toEqual({
        prelude: ['（'],
        source: ['本当？）'],
        sourceOffset: 0,
      });
    });

    it('still trims the excerpt to the prelude length limit', () => {
      const quoted =
        '「' + 'あ。'.repeat(MAX_SOURCE_CONTEXT_PRELUDE_LENGTH) + '」と言った';
      const text = quoted + '今日は晴れです。';
      const context = buildSourceContext(
        contextAround(text, text.indexOf('晴れ')),
        '晴れ'.length
      );

      const preludeText = context.excerpt.prelude
        .map((part) => (typeof part === 'string' ? part : part.base.join('')))
        .join('');
      expect(preludeText).toBe(
        '…' + (quoted + '今日は').slice(1 - MAX_SOURCE_CONTEXT_PRELUDE_LENGTH)
      );
      expect(context.excerpt.source).toEqual(['晴れです。']);
    });

    it('does not end the excerpt at a dot in a number', () => {
      const text = '円周率は3.14です。';
      const context = buildSourceContext(
        contextAround(text, text.indexOf('です')),
        'です'.length
      );

      expect(context.excerpt).toEqual({
        prelude: ['円周率は3.14'],
        source: ['です。'],
        sourceOffset: 0,
      });
    });

    it('does not end the excerpt at a ? or dot in a URL', () => {
      const text = 'https://example.com/?q=日本を見て。今日は晴れです。';
      const context = buildSourceContext(
        contextAround(text, text.indexOf('見て')),
        '見て'.length
      );

      expect(context.excerpt).toEqual({
        prelude: ['https://example.com/?q=日本を'],
        source: ['見て。'],
        sourceOffset: 0,
      });
    });

    it('does not end the excerpt at an ellipsis', () => {
      const text = 'それは……違うの。今日は晴れです。';
      const context = buildSourceContext(
        contextAround(text, text.indexOf('違う')),
        '違う'.length
      );

      expect(context.excerpt).toEqual({
        prelude: ['それは……'],
        source: ['違うの。'],
        sourceOffset: 0,
      });
    });
  });
});

function contextAround(text: string, lookupStart: number): RawSourceContext {
  return {
    prelude: [text.slice(0, lookupStart)],
    source: [text.slice(lookupStart)],
    sourceOffset: 0,
    baseOffset: 0,
  };
}
