import {
  type SourceSentence,
  extractSentence,
  findSentenceBounds,
} from '../source-sentence';

import {
  type ContextPart,
  getPartLength,
  mergeAdjacentStrings,
  trimByMaxLength,
} from './context-utils';

export type SourceContext = {
  /**
   * True if the source text is from a ruby transcription (i.e. an <rt>
   * element).
   */
  inTranscription?: boolean;

  /**
   * A short excerpt around the looked-up text that keeps any ruby, for
   * flashcards.
   *
   * It keeps about 40 characters on each side of the looked-up text. Like
   * `sentence`, endings inside 「」 or 『』 quotes don't count and a closing
   * quote followed by と or って continues the excerpt. It also stops at block
   * boundaries and at newlines in preformatted text.
   */
  excerpt: SourceExcerpt;

  /**
   * The whole sentence around the looked-up text, as plain text.
   *
   * Unlike `excerpt`, it follows the sentence to its real end, so e.g.
   * 「行こう。」と言った stays whole. It holds at most
   * MAX_SOURCE_SENTENCE_LENGTH code units.
   *
   * Each ruby becomes its base text, even when the lookup starts in an <rt>.
   * Then `sentence.text` doesn't contain the looked-up text. See
   * SourceSentence.offset for where the offset points in that case.
   */
  sentence: SourceSentence;
};

export type SourceExcerpt = {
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
};

/**
 * The source context as collected from the DOM, before we extract the sentence
 * and trim the excerpt.
 *
 * The fields mean the same as in SourceContext and SourceExcerpt, but
 * `prelude` and `source` are untrimmed and may contain SOURCE_BREAK parts.
 */
export type RawSourceContext = {
  prelude: Array<RawSourcePart>;
  source: Array<RawSourcePart>;
  sourceOffset: number;
  inTranscription?: boolean;

  /**
   * Like `sourceOffset`, but always within the ruby base text, which is all
   * the sentence reads. It differs from `sourceOffset` only when the lookup
   * starts in an <rt>.
   */
  baseOffset: number;
};

export type RawSourcePart = string | SourceRuby | typeof SOURCE_BREAK;

/**
 * Marks a block boundary or a newline in preformatted text in a
 * RawSourceContext.
 */
export const SOURCE_BREAK = Symbol('source break');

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
  // also cut the text to a short excerpt.
  const sentence = extractContextSentence(rawContext);

  // Stop the excerpt at the nearest break on each side, as for the sentence.
  const { inTranscription, sourceOffset } = rawContext;
  let prelude = trimPreludeByBreaks(rawContext.prelude);
  let source = trimSourceByBreaks(rawContext.source);

  // Merge adjacent strings
  prelude = mergeAdjacentStrings(prelude);
  source = mergeAdjacentStrings(source);

  // Trim to the sentence around the lookup, using the same rules as
  // `sentence` so quoted text stays in the excerpt too. Unlike `sentence`, we
  // keep ruby parts.
  ({ prelude, source } = trimContextToSentence(
    prelude,
    source,
    rawContext.baseOffset
  ));

  // Trim whitespace
  prelude = trimPreludeWhitespace(prelude);

  // Trim by max length
  //
  // We'll further trim the content when we go to use it but this just ensures
  // we don't end up trying to pass around megabytes of text if the user looks
  // up text in a really crazy document.
  prelude = trimPreludeByMaxLength(prelude);
  source = trimSourceByMaxLength(source, textLen);

  return {
    inTranscription,
    excerpt: { prelude, source, sourceOffset },
    sentence,
  };
}

// ----------------------------------------------------------------------------
//
// Breaks
//
// ----------------------------------------------------------------------------

function trimPreludeByBreaks(
  prelude: Array<RawSourcePart>
): Array<string | SourceRuby> {
  return prelude
    .slice(prelude.lastIndexOf(SOURCE_BREAK) + 1)
    .filter(isNotBreak);
}

function isNotBreak(part: RawSourcePart): part is string | SourceRuby {
  return part !== SOURCE_BREAK;
}

function trimSourceByBreaks(
  source: Array<RawSourcePart>
): Array<string | SourceRuby> {
  const breakIndex = source.indexOf(SOURCE_BREAK);
  return (breakIndex === -1 ? source : source.slice(0, breakIndex)).filter(
    isNotBreak
  );
}

// ----------------------------------------------------------------------------
//
// Sentence bounds
//
// ----------------------------------------------------------------------------

function trimContextToSentence(
  prelude: Array<ContextPart>,
  source: Array<ContextPart>,
  baseOffset: number
): { prelude: Array<ContextPart>; source: Array<ContextPart> } {
  const preludeText = flattenParts(prelude);
  const text = preludeText + flattenParts(source);
  const lookupStart = Math.min(preludeText.length + baseOffset, text.length);
  const [start, end] = findSentenceBounds(text, lookupStart);

  return {
    prelude: trimPartsByRange(prelude, start, preludeText.length),
    source: trimSourceByRange(
      source,
      Math.max(start - preludeText.length, 0),
      end - preludeText.length
    ),
  };
}

/**
 * Returns the parts of `source` that cover the flattened text range
 * [`start`, `end`).
 *
 * We always keep the first part, where the lookup starts and `sourceOffset`
 * points into it. When that part is a ruby with no base text, e.g. when its
 * base is an image, it measures 0 characters, so the range never covers it.
 * The range can also be empty when that ruby is all `source` holds.
 */
function trimSourceByRange(
  source: Array<ContextPart>,
  start: number,
  end: number
): Array<ContextPart> {
  const [firstPart, ...rest] = source;
  if (firstPart === undefined) {
    return [];
  }

  // A ruby with no base text has length 0, so it doesn't shift the offsets
  // of the remaining parts.
  if (getPartLength(firstPart) === 0) {
    return [firstPart, ...trimPartsByRange(rest, start, end)];
  }

  return trimPartsByRange(source, start, end);
}

/**
 * Returns the parts of `parts` that cover the flattened text range
 * [`start`, `end`).
 *
 * A ruby part is kept whole so its base spans stay paired with their
 * transcriptions, even when the range starts or ends inside it.
 */
function trimPartsByRange(
  parts: Array<ContextPart>,
  start: number,
  end: number
): Array<ContextPart> {
  if (start >= end) {
    return [];
  }

  const result: Array<ContextPart> = [];
  let offset = 0;

  for (const part of parts) {
    const partLength = getPartLength(part);
    const partStart = offset;
    const partEnd = offset + partLength;
    offset = partEnd;

    if (partEnd <= start) {
      continue;
    }
    if (partStart >= end) {
      break;
    }

    if (typeof part === 'string') {
      const from = Math.max(start - partStart, 0);
      const to = Math.min(end - partStart, partLength);
      result.push(part.slice(from, to));
    } else {
      result.push(part);
    }
  }

  return result;
}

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

function extractContextSentence({
  prelude,
  source,
  baseOffset,
}: RawSourceContext): SourceSentence {
  const preludeText = flattenParts(prelude);
  const text = preludeText + flattenParts(source);

  return extractSentence(text, preludeText.length + baseOffset);
}

function flattenParts(parts: Array<RawSourcePart>): string {
  return parts.map(flattenPart).join('');
}

function flattenPart(part: RawSourcePart): string {
  // extractSentence reads '\n' as a break. The collected text never contains
  // newlines since we collapse them, so this '\n' can't be confused with one.
  if (part === SOURCE_BREAK) {
    return '\n';
  }

  if (typeof part === 'string') {
    return part;
  }

  return part.base.join('');
}
