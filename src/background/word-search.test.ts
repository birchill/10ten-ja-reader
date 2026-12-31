import { describe, expect, it } from 'vitest';

import { MAX_CHOON_VARIANTS } from '../common/limits';
import { normalizeInput } from '../utils/normalize';

import type { DictionaryWordResult } from './search-result';
import { wordSearch } from './word-search';
import { addYoonToNoSplitMask } from './yoon';

describe('wordSearch', () => {
  it('does not split inside indivisible boundaries while shortening', async () => {
    const input = 'けんせいしてたすけに';
    const [normalized, inputLengths] = normalizeInput(input);
    const lookups: Array<string> = [];

    const result = await wordSearch({
      getWords: async ({ input }) => {
        lookups.push(input);
        return input === 'けんせいして'
          ? [makeWordResult({ id: 1, reading: input })]
          : [];
      },
      input: normalized,
      inputLengths,
      noSplitMask: 1 << 6,
      maxResults: 10,
    });

    expect(result?.matchLen).toBe(6);
    expect(lookups).toContain('けんせいして');
    expect(lookups).not.toContain('けんせいしてた');
  });

  it('does not split a trailing yoon when shortening', async () => {
    const [normalized, inputLengths] = normalizeInput('きゃ');
    const lookups: Array<string> = [];

    await wordSearch({
      getWords: async ({ input }) => {
        lookups.push(input);
        return [];
      },
      input: normalized,
      inputLengths,
      noSplitMask: addYoonToNoSplitMask({ input: normalized }),
      maxResults: 10,
    });

    expect(lookups).toContain('きゃ');
    expect(lookups).not.toContain('き');
  });

  it('does not split a yoon separated by stripped zwnj when shortening', async () => {
    const [normalized, inputLengths] = normalizeInput('き\u200cゃ');
    const lookups: Array<string> = [];

    await wordSearch({
      getWords: async ({ input }) => {
        lookups.push(input);
        return [];
      },
      input: normalized,
      inputLengths,
      noSplitMask: addYoonToNoSplitMask({ input: normalized }),
      maxResults: 10,
    });

    expect(lookups).toContain('きゃ');
    expect(lookups).not.toContain('き');
  });

  it('tries choon-expanded variants', async () => {
    const [normalized, inputLengths] = normalizeInput('そーゆー');
    const lookups: Array<string> = [];

    const result = await wordSearch({
      getWords: async ({ input }) => {
        lookups.push(input);
        return input === 'そうゆう'
          ? [makeWordResult({ id: 3, reading: input })]
          : [];
      },
      input: normalized,
      inputLengths,
      maxResults: 10,
    });

    expect(result?.matchLen).toBe(4);
    expect(lookups).toContain('そうゆう');
  });

  it.each([
    ['そ〜ゆ〜', 'そうゆう'],
    ['そ～ゆ～', 'そうゆう'],
  ])('treats a wave dash in %s like ー', async (text, expected) => {
    const [normalized, inputLengths] = normalizeInput(text);

    const result = await wordSearch({
      getWords: async ({ input }) =>
        input === expected ? [makeWordResult({ id: 5, reading: input })] : [],
      input: normalized,
      inputLengths,
      maxResults: 10,
    });

    expect(result?.matchLen).toBe(4);
  });

  it.each([
    // "from ...", not カラー ("color")
    ['から〜', ['からー']],
    // "Paris to London", not パリー ("parry")
    ['パリ〜ロンドン', ['パリー', 'パリイ']],
  ])('does not look up %s as a longer word', async (text, longerWords) => {
    const [normalized, inputLengths] = normalizeInput(text);
    const lookups: Array<string> = [];

    await wordSearch({
      getWords: async ({ input }) => {
        lookups.push(input);
        return [];
      },
      input: normalized,
      inputLengths,
      maxResults: 10,
    });

    for (const word of longerWords) {
      expect(lookups).not.toContain(word);
    }
  });

  it('tries 旧字体 to 新字体 variants', async () => {
    const [normalized, inputLengths] = normalizeInput('國語');
    const lookups: Array<string> = [];

    const result = await wordSearch({
      getWords: async ({ input }) => {
        lookups.push(input);
        return input === '国語'
          ? [makeWordResult({ id: 4, reading: input })]
          : [];
      },
      input: normalized,
      inputLengths,
      maxResults: 10,
    });

    expect(result?.matchLen).toBe(2);
    expect(lookups).toContain('国語');
  });

  it('bounds ー expansion for a long run of お-row long vowels', async () => {
    // Each コー can expand to コウ or コオ, so without a limit this is 2^16
    // variants at the first substring alone, and several seconds of work.
    const [normalized, inputLengths] = normalizeInput('コー'.repeat(16));
    const lookups: Array<string> = [];

    await wordSearch({
      getWords: async ({ input }) => {
        lookups.push(input);
        return [];
      },
      input: normalized,
      inputLengths,
      maxResults: 10,
    });

    // MAX_CHOON_VARIANTS (16) expansions plus the input itself, per substring
    // length, times however many deinflection candidates each produces.
    expect(lookups.length).toBeLessThan(
      normalized.length * (MAX_CHOON_VARIANTS + 1) * 4
    );
  });
});

function makeWordResult({
  id,
  reading,
}: {
  id: number;
  reading: string;
}): DictionaryWordResult {
  return {
    id,
    k: [],
    r: [{ ent: reading, app: 0, matchRange: [0, reading.length] }],
    s: [{ g: ['test'], match: true }],
  } as unknown as DictionaryWordResult;
}
