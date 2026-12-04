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
   * The whole sentence around the looked-up text.
   *
   * `prelude` and `source` hold shorter flashcard context. They stop at the
   * first sentence-ending mark, such as 。, and keep about 40 characters on
   * each side of the word.
   *
   * This field follows the sentence to its real end, so 「行こう。」と言った
   * stays whole. It holds at most MAX_SOURCE_SENTENCE_LENGTH code units.
   */
  sentence: SourceSentence;
};

export type SourceSentence = {
  /**
   * The sentence as plain text.
   *
   * Each ruby becomes its base text, or its transcription when
   * `SourceContext.inTranscription` is true. That way `text` contains the
   * looked-up text exactly as it was scanned.
   *
   * We cut a sentence longer than MAX_SOURCE_SENTENCE_LENGTH down to the part
   * around the looked-up text. `truncated` says which side we cut.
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
  // Extract the sentence before the steps below trim the context. Those steps
  // drop the break markers, which the sentence needs to find its ends. They
  // also cut the text to a short flashcard excerpt.
  const sentence = extractSentence(rawContext);

  // The flashcard context doesn't stop at blocks or line breaks, so drop the
  // break markers.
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
 * Real sentences rarely reach this length. So this cap mostly limits text
 * with no sentence end, such as a long list. A short cap also keeps the result
 * usable as a search query or an on-page highlight.
 */
export const MAX_SOURCE_SENTENCE_LENGTH = 200;

function extractSentence(rawContext: RawSourceContext): SourceSentence {
  const { inTranscription = false } = rawContext;
  const prelude = flattenParts(rawContext.prelude, inTranscription);
  const text = prelude + flattenParts(rawContext.source, inTranscription);
  const wordStart = Math.min(
    prelude.length + rawContext.sourceOffset,
    text.length
  );

  // Scan at most MAX_SOURCE_SENTENCE_LENGTH code units on each side of the
  // word. If a side has no boundary in that range, the range edge becomes the
  // sentence edge. That edge is either the end of the text or a cut.
  const startLimit = Math.max(0, wordStart - MAX_SOURCE_SENTENCE_LENGTH);
  const endLimit = Math.min(
    text.length,
    wordStart + MAX_SOURCE_SENTENCE_LENGTH
  );
  const foundStart = findSentenceStart(text, wordStart, startLimit);
  let start = foundStart ?? startLimit;
  // Scan one code unit past `endLimit`. A sentence that starts at the word can
  // fill the cap exactly, with its break marker at `endLimit`. Finding that
  // marker stops us from marking the end as cut.
  const foundEnd = findSentenceEnd(
    text,
    start,
    wordStart,
    Math.min(text.length, endLimit + 1)
  );
  let end = foundEnd ?? endLimit;
  // A side with no boundary in range is cut, unless the range reaches the edge
  // of the text. (Whitespace right at the range edge can flag a side that lost
  // nothing.) Flag that here, because the length check below can miss it.
  // For example, a sentence can start at the word and run past `endLimit`. We
  // then keep exactly a cap's worth of text, so the length check doesn't run.
  let cutStart = foundStart === null && startLimit > 0;
  let cutEnd = foundEnd === null && endLimit < text.length;

  // Trim whitespace before checking the length, so an indent or trailing
  // spaces don't push a sentence over the cap.
  [start, end] = trimWhitespace(text, start, end, wordStart);

  // Cut a sentence longer than the cap down to the cap. Keep up to half the
  // cap before the word and the rest after it. If the sentence ends before
  // that rest is used up, keep more text before the word instead.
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

    cutStart ||= start > sentenceStart;
    cutEnd ||= end < sentenceEnd;
  }

  // Don't split a surrogate pair. Check after every kind of cut: the scan
  // range can also cut a sentence that the window leaves alone.
  if (isLowSurrogate(text.charCodeAt(start))) {
    start++;
  }
  if (isHighSurrogate(text.charCodeAt(end - 1))) {
    end--;
  }

  // A cut can land next to whitespace, so trim again.
  [start, end] = trimWhitespace(text, start, end, wordStart);

  return {
    text: text.slice(start, end),
    offset: wordStart - start,
    truncated: toSentenceTruncation(cutStart, cutEnd),
  };
}

// The looked-up text never starts with whitespace, so trimming can't move
// `start` past `wordStart`.
function trimWhitespace(
  text: string,
  start: number,
  end: number,
  wordStart: number
): [start: number, end: number] {
  while (start < wordStart && /\s/.test(text[start]!)) {
    start++;
  }
  while (end > wordStart && /\s/.test(text[end - 1]!)) {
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
 * Returns where the word's sentence starts. That is the end of the nearest
 * sentence boundary or break marker that ends at or before `wordStart`.
 *
 * Returns null if there is none between `limit` and `wordStart`.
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

    // Skip a boundary that ends after `wordStart`. It ends the word's own
    // sentence, as when the word starts on the 」 of 。」.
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
  // A full stop followed by a letter or digit is part of a number,
  // abbreviation or URL, as in 3.14 or example.com. It doesn't end a sentence.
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
