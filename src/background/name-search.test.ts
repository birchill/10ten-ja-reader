import { describe, expect, it, vi } from 'vitest';

import { normalizeInput } from '../utils/normalize';

import { nameSearch } from './name-search';

vi.mock('@birchill/jpdict-idb', () => ({
  getNames: async (input: string) =>
    input === 'ゆうこ'
      ? [{ id: 1, r: ['ゆうこ'], tr: [{ det: ['Yuuko'] }] }]
      : [],
}));

describe('nameSearch', () => {
  it('treats a wave dash like ー', async () => {
    const [normalized, inputLengths] = normalizeInput('ゆ〜こ');

    const result = await nameSearch({
      input: normalized,
      inputLengths,
      maxResults: 10,
    });

    expect(result?.matchLen).toBe(3);
  });
});
