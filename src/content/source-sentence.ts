import { isHighSurrogate, isLowSurrogate } from '../utils/utf16';

import { createCharSetChecker } from './flashcards/context-utils';

export type SourceSentence = {
  /**
   * The sentence as plain text.
   *
   * A <br> becomes a '\n', but the sentence reads across it.
   *
   * We cut a sentence longer than MAX_SOURCE_SENTENCE_LENGTH down to the part
   * around the looked-up text. `truncated` says which side we cut.
   */
  text: string;

  /**
   * Where the looked-up text starts within `text`, in UTF-16 code units.
   *
   * The looked-up text can run past the end of `text`. The lookup reads
   * across an ending such as ！, but the sentence stops there.
   *
   * A sentence holds only ruby base text. So when the lookup starts in an
   * <rt>, `text` doesn't contain the looked-up text. Then `offset` points at
   * the start of the base span that <rt> annotates, e.g. 仮 for a lookup at
   * が in 振<rt>ふ</rt>り<rt></rt>仮<rt>が</rt>名<rt>な</rt>. If we can't pair
   * the <rt> with its base span, `offset` points at the start of the ruby's
   * base text instead. That happens when an <rt> comes before its base text,
   * or when the <rt> has no base span of its own.
   */
  offset: number;

  /**
   * Which side of the looked-up text, if any, lost part of the sentence when we
   * cut it to MAX_SOURCE_SENTENCE_LENGTH.
   */
  truncated: SentenceTruncation;
};

/**
 * Where we cut a sentence to MAX_SOURCE_SENTENCE_LENGTH.
 *
 * This only reports that cap. The text we get can already be cut short, as
 * with Google Docs, where we only see the text near the lookup.
 *
 * - 'none': we didn't cut the sentence.
 * - 'start': we cut text before the looked-up text.
 * - 'end': we cut text after the looked-up text.
 * - 'both': we cut text on both sides.
 */
export type SentenceTruncation = 'none' | 'start' | 'end' | 'both';

/**
 * The longest sentence we return, in UTF-16 code units. It mostly limits text
 * with no sentence ending, such as a long list.
 */
export const MAX_SOURCE_SENTENCE_LENGTH = 200;

/**
 * Returns the sentence around the looked-up text, which starts at
 * `lookupStart` in `text`.
 *
 * A sentence ends at a sentence ending, such as 。 or ！」, or at a break.
 * `breaks` holds the positions in `text` where a break falls, such as a block
 * boundary. A break at position i falls just before `text[i]`. A '\n' in
 * `text` isn't a break.
 */
export function extractSentence(
  text: string,
  lookupStart: number,
  breaks: ReadonlyArray<number> = []
): SourceSentence {
  lookupStart = Math.min(lookupStart, text.length);

  let [start, end] = findSentenceBounds(text, lookupStart, new Set(breaks));

  // Trim whitespace before applying the cap, so an indent or trailing spaces
  // don't push a sentence over it.
  [start, end] = trimWhitespace(text, start, end, lookupStart);
  const sentenceStart = start;
  const sentenceEnd = end;

  // Cut a sentence longer than the cap down to the cap. Keep up to half the
  // cap before the looked-up text and the rest after it. If the sentence ends
  // before that rest is used up, keep more text before the looked-up text
  // instead.
  if (end - start > MAX_SOURCE_SENTENCE_LENGTH) {
    start = Math.max(
      start,
      Math.min(
        lookupStart - MAX_SOURCE_SENTENCE_LENGTH / 2,
        end - MAX_SOURCE_SENTENCE_LENGTH
      )
    );
    end = start + MAX_SOURCE_SENTENCE_LENGTH;
  }

  const truncated = toSentenceTruncation(
    start > sentenceStart,
    end < sentenceEnd
  );

  // Don't split a surrogate pair at a cut.
  if (isLowSurrogate(text.charCodeAt(start))) {
    start++;
  }
  if (isHighSurrogate(text.charCodeAt(end - 1))) {
    end--;
  }

  // A cut can land next to whitespace, so trim again.
  [start, end] = trimWhitespace(text, start, end, lookupStart);

  return {
    text: text.slice(start, end),
    offset: lookupStart - start,
    truncated,
  };
}

/**
 * Returns the start and end of the sentence around `lookupStart`.
 *
 * Each ending or break before the looked-up text moves the start past it. The
 * first one after the start of the looked-up text is the end. An ending
 * counts as after when it only finishes after `lookupStart`, as when the
 * lookup starts on the ） of 。）.
 *
 * Endings inside a 「」 or 『』 quote don't count, so 「雨だ。寒い。」と言った。
 * is one sentence. So is 「すごい！最高！」 followed by another sentence, and
 * an unclosed 「 runs to the next break or the cap.
 */
function findSentenceBounds(
  text: string,
  lookupStart: number,
  breaks: ReadonlySet<number>
): [start: number, end: number] {
  let start = 0;
  let quoteDepth = 0;

  for (let i = 0; i < text.length; i++) {
    // A break just before the looked-up text starts the sentence, so only a
    // later one ends it.
    if (breaks.has(i)) {
      if (i > lookupStart) {
        return [start, i];
      }
      start = i;
      quoteDepth = 0;
    }

    const char = text[i]!;
    if (isOpeningQuote(char)) {
      quoteDepth++;
      continue;
    }
    if (isClosingQuote(char)) {
      // Ignore a stray closing quote.
      quoteDepth = Math.max(quoteDepth - 1, 0);
      continue;
    }

    if (quoteDepth > 0 || !isSentenceTerminator(char)) {
      continue;
    }

    const endingEnd = sentenceEndingAt(text, i);
    if (endingEnd === null) {
      continue;
    }
    if (endingEnd > lookupStart) {
      return [start, endingEnd];
    }
    start = endingEnd;
  }

  return [start, text.length];
}

/**
 * Given a sentence terminator at `index`, returns the index just past the
 * sentence ending it starts, or null if it does not end a sentence.
 *
 * The ending takes in any further terminators (e.g. ！？) and closing
 * brackets or quotes (e.g. 。」).
 */
function sentenceEndingAt(text: string, index: number): number | null {
  // A full stop or ? followed by a letter or digit is part of a number,
  // abbreviation or URL, as in 3.14, example.com or ?q=. It doesn't end a
  // sentence.
  const char = text[index];
  if (
    (char === '.' || char === '．' || char === '?') &&
    isAlphanumeric(text[index + 1] ?? '')
  ) {
    return null;
  }

  // An ellipsis such as ... doesn't end a sentence. Dialogue often pauses
  // mid-sentence, as in 待って...行かないで。
  if (
    (char === '.' || char === '．') &&
    (text[index - 1] === char || text[index + 1] === char)
  ) {
    return null;
  }

  let end = index + 1;
  while (end < text.length && isSentenceTerminator(text[end]!)) {
    end++;
  }

  let closedQuote = false;
  while (end < text.length && isClosingPunctuation(text[end]!)) {
    end++;
    closedQuote = true;
  }

  // A quotation followed by a quotative particle continues the sentence, as
  // in “行こう。”と言った。 (Endings inside 「」 and 『』 never count.)
  if (
    closedQuote &&
    (text.startsWith('と', end) || text.startsWith('って', end))
  ) {
    return null;
  }

  return end;
}

const isSentenceTerminator = createCharSetChecker([
  '。',
  '｡',
  '！',
  '？',
  '!',
  '?',
  '‼',
  '⁇',
  '⁈',
  '⁉',
  '．',
  '.',
]);

const isOpeningQuote = createCharSetChecker(['「', '『', '｢']);

const isClosingQuote = createCharSetChecker(['」', '』', '｣']);

const isClosingPunctuation = createCharSetChecker([
  '」',
  '』',
  '｣',
  '）',
  ')',
  '］',
  ']',
  '｝',
  '}',
  '〉',
  '》',
  '】',
  '〕',
  '〗',
  '〙',
  '〛',
  '”',
  '’',
  '"',
  "'",
  '＂',
  '＇',
  '»',
  '›',
]);

function isAlphanumeric(char: string): boolean {
  return /^[0-9A-Za-z０-９Ａ-Ｚａ-ｚ]$/.test(char);
}

// The looked-up text never starts with whitespace, so trimming can't move
// `start` past `lookupStart`.
function trimWhitespace(
  text: string,
  start: number,
  end: number,
  lookupStart: number
): [start: number, end: number] {
  while (start < lookupStart && /\s/.test(text[start]!)) {
    start++;
  }
  while (end > lookupStart && /\s/.test(text[end - 1]!)) {
    end--;
  }
  return [start, end];
}

function toSentenceTruncation(
  cutStart: boolean,
  cutEnd: boolean
): SentenceTruncation {
  if (cutStart && cutEnd) {
    return 'both';
  }
  if (cutStart) {
    return 'start';
  }
  return cutEnd ? 'end' : 'none';
}
