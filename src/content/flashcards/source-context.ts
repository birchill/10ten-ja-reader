import { type SourceSentence, extractSentence } from '../source-sentence';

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
   * True if the source text is from a ruby transcription (i.e. an <rt>
   * element).
   */
  inTranscription?: boolean;

  /**
   * A short excerpt around the looked-up text that keeps any ruby, for
   * flashcards.
   *
   * It keeps about 40 characters on each side of the looked-up text and stops
   * at the first sentence-ending mark, such as 。, even inside a quote.
   */
  excerpt: SourceExcerpt;

  /**
   * The whole sentence around the looked-up text, as plain text.
   *
   * Unlike `excerpt`, it follows the sentence to its real end, so e.g.
   * 「行こう。」と言った stays whole. It holds at most
   * MAX_SOURCE_SENTENCE_LENGTH code units.
   *
   * Each ruby becomes its base text, or its transcription when
   * `inTranscription` is true. That way `sentence.text` contains the
   * looked-up text exactly as it was scanned.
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
 * `prelude` and `source` are untrimmed.
 */
export type RawSourceContext = {
  prelude: Array<string | SourceRuby>;
  source: Array<string | SourceRuby>;
  sourceOffset: number;
  inTranscription?: boolean;
};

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
  // Extract the sentence before the steps below cut the context down to a
  // short excerpt.
  const sentence = extractContextSentence(rawContext);

  // Merge adjacent strings
  let prelude = mergeAdjacentStrings(rawContext.prelude);
  let source = mergeAdjacentStrings(rawContext.source);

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

  const { inTranscription, sourceOffset } = rawContext;
  return {
    inTranscription,
    excerpt: { prelude, source, sourceOffset },
    sentence,
  };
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

function extractContextSentence(rawContext: RawSourceContext): SourceSentence {
  const { inTranscription = false } = rawContext;
  const prelude = flattenParts(rawContext.prelude, inTranscription);
  const text = prelude + flattenParts(rawContext.source, inTranscription);

  return extractSentence(text, prelude.length + rawContext.sourceOffset);
}

function flattenParts(
  parts: Array<string | SourceRuby>,
  inTranscription: boolean
): string {
  return parts.map((part) => flattenPart(part, inTranscription)).join('');
}

function flattenPart(
  part: string | SourceRuby,
  inTranscription: boolean
): string {
  if (typeof part === 'string') {
    return part;
  }

  return (inTranscription ? part.transcription : part.base).join('');
}
