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
   * It keeps about 40 characters on each side of the looked-up text. It stops
   * at the first sentence-ending mark, such as 。, even inside a quote. Like
   * `sentence`, it also stops at block boundaries and at newlines in
   * preformatted text.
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
 * `prelude` and `source` are untrimmed and may contain SOURCE_BREAK and
 * SOURCE_LINE_BREAK parts.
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

export type RawSourcePart =
  string | SourceRuby | typeof SOURCE_BREAK | typeof SOURCE_LINE_BREAK;

/**
 * Marks a block boundary or a newline in preformatted text in a
 * RawSourceContext.
 */
export const SOURCE_BREAK = Symbol('source break');

/**
 * Marks a <br> in a RawSourceContext. Unlike SOURCE_BREAK, it doesn't end the
 * sentence or the excerpt. The sentence keeps it as a '\n' and the excerpt
 * drops it.
 */
export const SOURCE_LINE_BREAK = Symbol('source line break');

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
  return part !== SOURCE_BREAK && part !== SOURCE_LINE_BREAK;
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

function extractContextSentence({
  prelude,
  source,
  baseOffset,
}: RawSourceContext): SourceSentence {
  const preludeLength = flattenParts(prelude).text.length;
  const { text, breaks } = flattenParts([...prelude, ...source]);

  return extractSentence(text, preludeLength + baseOffset, breaks);
}

function flattenParts(parts: Array<RawSourcePart>): {
  text: string;
  breaks: Array<number>;
} {
  let text = '';
  const breaks: Array<number> = [];

  for (const part of parts) {
    if (part === SOURCE_BREAK) {
      breaks.push(text.length);
    } else if (part === SOURCE_LINE_BREAK) {
      text += '\n';
    } else if (typeof part === 'string') {
      text += part;
    } else {
      text += part.base.join('');
    }
  }

  return { text, breaks };
}
