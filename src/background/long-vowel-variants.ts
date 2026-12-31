import { expandChoon } from '@birchill/normal-jp';

import { MAX_CHOON_VARIANTS } from '../common/limits';

// Casual text often lengthens a vowel with a wave dash (〜) or full-width tilde
// (～) instead of ー, e.g. 行こ〜. Only do this after hiragana since after
// katakana it is often a range, e.g. パリ〜ロンドン.
export function getLongVowelVariants(input: string): Array<string> {
  const withChoon = input.replace(
    /([ぁ-ゖ])([〜～ー]+)/g,
    (_, kana: string, marks: string) => kana + 'ー'.repeat(marks.length)
  );
  return expandChoon(withChoon, { maxVariants: MAX_CHOON_VARIANTS });
}
