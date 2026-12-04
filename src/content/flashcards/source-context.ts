import {
  createCharSetChecker,
  forwardStringIterator,
  mergeAdjacentStrings,
  reverseIterator,
  reverseStringIterator,
  trimByMaxLength,
} from './context-utils';

export type SourceContext = {
  /**
   * Text that comes from before the source text we looked up.
   */
  prelude: Array<string | SourceRuby>;

  /**
   * The text to look up plus some following text beyond what is needed for
   * the maximum lookup length.
   */
  source: Array<string | SourceRuby>;

  /**
   * Indicates the offset within a ruby base or transcription (if
   * `inTranscription` is true) in UTF-16 bytes.
   */
  sourceOffset: number;

  /**
   * True if the source text is from a ruby transcription (i.e. an <rt>
   * element).
   */
  inTranscription?: boolean;

  /**
   * The whole sentence around the source text.
   *
   * Unlike `prelude` and `source`, which stop at the nearest clause-ending
   * punctuation for flashcards, this spans the full sentence.
   */
  sentence: SourceSentence;
};

export type SourceSentence = {
  /**
   * The sentence as plain text.
   *
   * Ruby is flattened to its base text, or to its transcription when
   * `inTranscription` is true, so that `text` reads the same way as the
   * looked-up text. A sentence longer than MAX_SOURCE_SENTENCE_LENGTH is cut to
   * a window around the looked-up text.
   */
  text: string;

  /**
   * Where the looked-up text starts within `text`, in UTF-16 code units.
   */
  offset: number;

  /**
   * Which side of the looked-up text, if any, lost part of the sentence when we
   * cut it to MAX_SOURCE_SENTENCE_LENGTH.
   */
  truncated: SentenceTruncation;
};

/**
 * Where a sentence was cut to MAX_SOURCE_SENTENCE_LENGTH.
 *
 * - 'none': `text` is the whole sentence.
 * - 'start': text before the looked-up text was cut off.
 * - 'end': text after the looked-up text was cut off.
 * - 'both': text on both sides was cut off.
 */
export type SentenceTruncation = 'none' | 'start' | 'end' | 'both';

/**
 * The source context as collected from the DOM, before we extract the sentence
 * and trim the flashcard context.
 *
 * `prelude` and `source` may contain SOURCE_CONTEXT_BREAK parts.
 */
export type RawSourceContext = Omit<SourceContext, 'sentence'>;

/**
 * Marks a block boundary or line break in a RawSourceContext.
 *
 * The collected text never contains newlines since we collapse them, so a
 * newline is free to use as a marker.
 */
export const SOURCE_CONTEXT_BREAK = '\n';

export type SourceRuby = {
  /**
   * The base text of a ruby element, split up into individual base spans.
   */
  base: Array<string>;

  /**
   * The transcription text of a ruby element, split up into individual
   * transcription spans.
   */
  transcription: Array<string>;
};

export function buildSourceContext(
  rawContext: RawSourceContext,
  textLen: number
): SourceContext {
  // Extract the sentence before trimming since trimming stops at the nearest
  // clause and drops the break markers.
  const sentence = extractSentence(rawContext);

  // Drop break markers so that the flashcard context is the same as before we
  // started recording them.
  let prelude = rawContext.prelude.filter(
    (part) => part !== SOURCE_CONTEXT_BREAK
  );
  let source = rawContext.source.filter(
    (part) => part !== SOURCE_CONTEXT_BREAK
  );

  // Merge adjacent strings
  prelude = mergeAdjacentStrings(prelude);
  source = mergeAdjacentStrings(source);

  // Trim by hard stops
  prelude = trimPreludeByHardStops(prelude);
  source = trimSourceByHardStops(source);

  // Trim whitespace
  prelude = trimPreludeWhitespace(prelude);

  // Trim by max length
  //
  // We'll further trim the content when we go to use it but this just ensures
  // we don't end up trying to pass around megabytes of text if the user looks
  // up text in a really crazy document.
  prelude = trimPreludeByMaxLength(prelude);
  source = trimSourceByMaxLength(source, textLen);

  return { ...rawContext, prelude, source, sentence };
}

// ----------------------------------------------------------------------------
//
// Hard stops
//
// ----------------------------------------------------------------------------

function trimPreludeByHardStops(
  prelude: Array<string | SourceRuby>
): Array<string | SourceRuby> {
  const result: Array<string | SourceRuby> = [];

  for (const [part] of reverseIterator(prelude)) {
    if (typeof part !== 'string') {
      result.unshift(part);
      continue;
    }

    for (const [char, i] of reverseStringIterator(part)) {
      if (isHardStop(char)) {
        if (i + 1 < part.length) {
          result.unshift(part.substring(i + 1));
        }
        return result;
      }
    }

    result.unshift(part);
  }

  return result;
}

function trimSourceByHardStops(
  source: Array<string | SourceRuby>
): Array<string | SourceRuby> {
  const result: Array<string | SourceRuby> = [];

  for (const part of source) {
    if (typeof part !== 'string') {
      result.push(part);
      continue;
    }

    for (const [char, i] of forwardStringIterator(part)) {
      if (isHardStop(char)) {
        result.push(part.substring(0, i + 1));
        return result;
      }
    }

    result.push(part);
  }

  return result;
}

const isHardStop = createCharSetChecker(['。', '！', '？', '!', '?']);

// ----------------------------------------------------------------------------
//
// Whitespace
//
// ----------------------------------------------------------------------------

function trimPreludeWhitespace(
  prelude: Array<string | SourceRuby>
): Array<string | SourceRuby> {
  let foundStart = false;

  return prelude.reduce(
    (acc, part) => {
      if (foundStart) {
        acc.push(part);
        return acc;
      }

      if (typeof part === 'string') {
        const trimmed = part.trimStart();
        if (trimmed.length) {
          acc.push(trimmed);
          foundStart = true;
        }
      } else {
        acc.push(part);
        foundStart = true;
      }
      return acc;
    },
    [] as Array<string | SourceRuby>
  );
}

// ----------------------------------------------------------------------------
//
// Max length
//
// ----------------------------------------------------------------------------

export const MAX_SOURCE_CONTEXT_PRELUDE_LENGTH = 40;
export const MAX_SOURCE_CONTEXT_POSTLUDE_LENGTH = 40;

function trimPreludeByMaxLength(
  prelude: Array<string | SourceRuby>
): Array<string | SourceRuby> {
  return trimByMaxLength(prelude, {
    maxLength: MAX_SOURCE_CONTEXT_PRELUDE_LENGTH,
    direction: 'reverse',
    addEllipsis: true,
  });
}

function trimSourceByMaxLength(
  source: Array<string | SourceRuby>,
  textLen: number
): Array<string | SourceRuby> {
  return trimByMaxLength(source, {
    maxLength: textLen + MAX_SOURCE_CONTEXT_POSTLUDE_LENGTH,
    direction: 'forward',
    addEllipsis: true,
  });
}

// ----------------------------------------------------------------------------
//
// Sentence
//
// ----------------------------------------------------------------------------

/**
 * The longest sentence we return, in UTF-16 code units.
 *
 * The 10ten Web search API rejects a query longer than 1024 codepoints. See
 * MAX_QUERY_CHARS in birchill/10ten-data, src/api/src/query.rs.
 *
 * The API sits behind CloudFront, though, and CloudFront's URL limit is 8,192
 * bytes (per the AWS docs; we haven't tested it). Each Japanese character
 * takes 9 bytes once percent-encoded, so a Japanese query tops out at about 900
 * characters. 800 leaves headroom for the rest of the URL.
 *
 * A UTF-16 length is never less than the codepoint count, so a sentence within
 * this cap also fits the API's limit. The cap only matters for text without
 * terminators, such as a long list.
 */
export const MAX_SOURCE_SENTENCE_LENGTH = 800;

function extractSentence(rawContext: RawSourceContext): SourceSentence {
  const { inTranscription = false } = rawContext;
  const prelude = flattenParts(rawContext.prelude, inTranscription);
  const text = prelude + flattenParts(rawContext.source, inTranscription);
  const wordStart = Math.min(
    prelude.length + rawContext.sourceOffset,
    text.length
  );

  // Only scan as far as the cap could reach. If we find no boundary within
  // that range, the sentence carries on past it unless the text ends there.
  const startLimit = Math.max(0, wordStart - MAX_SOURCE_SENTENCE_LENGTH);
  const endLimit = Math.min(
    text.length,
    wordStart + MAX_SOURCE_SENTENCE_LENGTH
  );
  const foundStart = findSentenceStart(text, wordStart, startLimit);
  let start = foundStart ?? startLimit;
  // Scan one past the cap so that a break right at the cap still counts as
  // the end of a sentence that exactly fits.
  const foundEnd = findSentenceEnd(
    text,
    start,
    wordStart,
    Math.min(text.length, endLimit + 1)
  );
  let end = foundEnd ?? endLimit;
  // A sentence that starts at the word can reach the end limit without being
  // over the cap, so the window below wouldn't notice that we cut its end.
  // There's no such case for the start: with no start boundary in reach, the
  // sentence is over the cap and the window always cuts the start.
  let cutStart = false;
  let cutEnd = foundEnd === null && endLimit < text.length;

  // Cut a long sentence to a window that gives the text before the word up to
  // half the length and the text after it the rest.
  if (end - start > MAX_SOURCE_SENTENCE_LENGTH) {
    const sentenceStart = start;
    const sentenceEnd = end;
    start = Math.max(
      start,
      Math.min(
        wordStart - MAX_SOURCE_SENTENCE_LENGTH / 2,
        end - MAX_SOURCE_SENTENCE_LENGTH
      )
    );
    end = start + MAX_SOURCE_SENTENCE_LENGTH;

    // Don't split a surrogate pair
    if (isLowSurrogate(text.charCodeAt(start))) {
      start++;
    }
    if (isHighSurrogate(text.charCodeAt(end - 1))) {
      end--;
    }

    cutStart = start > sentenceStart;
    cutEnd ||= end < sentenceEnd;
  }

  // Trim whitespace. The looked-up text never starts with whitespace so this
  // can't move `start` past `wordStart`.
  while (start < wordStart && /\s/.test(text[start]!)) {
    start++;
  }
  while (end > wordStart && /\s/.test(text[end - 1]!)) {
    end--;
  }

  return {
    text: text.slice(start, end),
    offset: wordStart - start,
    truncated: toSentenceTruncation(cutStart, cutEnd),
  };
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

function flattenParts(
  parts: Array<string | SourceRuby>,
  inTranscription: boolean
): string {
  return parts
    .map((part) =>
      typeof part === 'string'
        ? part
        : (inTranscription ? part.transcription : part.base).join('')
    )
    .join('');
}

/**
 * Returns the end of the nearest sentence boundary at or before `wordStart`,
 * or null if there is none between `limit` and `wordStart`.
 */
function findSentenceStart(
  text: string,
  wordStart: number,
  limit: number
): number | null {
  for (let i = wordStart - 1; i >= limit; i--) {
    const char = text[i]!;
    if (char === SOURCE_CONTEXT_BREAK) {
      return i + 1;
    }

    // A boundary that ends after `wordStart` ends the word's own sentence, as
    // when the word starts on a closing bracket after a terminator.
    if (isSentenceTerminator(char)) {
      const boundaryEnd = getSentenceBoundaryEnd(text, i);
      if (boundaryEnd !== null && boundaryEnd <= wordStart) {
        return boundaryEnd;
      }
    }
  }

  return null;
}

/**
 * Returns the end of the first sentence boundary that ends after `wordStart`,
 * or null if there is none before `limit`.
 */
function findSentenceEnd(
  text: string,
  sentenceStart: number,
  wordStart: number,
  limit: number
): number | null {
  // Start from the sentence start rather than `wordStart` in case the word
  // starts partway through a boundary, e.g. on the 」 of 。」.
  for (let i = sentenceStart; i < limit; i++) {
    const char = text[i]!;
    if (char === SOURCE_CONTEXT_BREAK) {
      return i;
    }

    if (isSentenceTerminator(char)) {
      const boundaryEnd = getSentenceBoundaryEnd(text, i);
      if (boundaryEnd !== null && boundaryEnd > wordStart) {
        return boundaryEnd;
      }
    }
  }

  return null;
}

/**
 * Given a sentence terminator at `index`, returns the index just past the
 * sentence boundary it starts, or null if it does not end a sentence.
 *
 * The boundary takes in any further terminators (e.g. ！？) and closing
 * brackets or quotes (e.g. 。」).
 */
function getSentenceBoundaryEnd(text: string, index: number): number | null {
  // A full stop between alphanumerics belongs to a number, abbreviation or
  // URL (e.g. 3.14, e.g., example.com) rather than ending a sentence.
  const char = text[index];
  if (
    (char === '.' || char === '．') &&
    isAlphanumeric(text[index + 1] ?? '')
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
  // in 「行こう。」と言った。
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

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}
