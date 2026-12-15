import {
  addNoSplitPoint,
  addRangeToNoSplitMask,
  assertNoSplitMaskLength,
} from '../common/no-split-mask';
import { nonJapaneseChar } from '../utils/char-range';
import { getParentOrShadowHost } from '../utils/dom-utils';
import { normalizeContext } from '../utils/normalize';

import {
  type RawSourceContext,
  type RawSourcePart,
  SOURCE_BREAK,
  SOURCE_LINE_BREAK,
  type SourceContext,
  type SourceRuby,
  buildSourceContext,
} from './flashcards/source-context';
import type { CursorPosition } from './get-cursor-position';
import {
  type SelectionMeta,
  extractGetTextMetadata,
  lookForMetadata,
} from './meta';
import type { TextRange } from './text-range';

export type ScanTextResult = {
  text: string;

  /**
   * Contains the set of nodes and their ranges where text was found.
   *
   * This will be null if, for example, the result is the text from an element's
   * title attribute.
   */
  textRange: TextRange;

  /**
   * Contains the surrounding text content.
   *
   * This will be null if the result is the text from an element's title
   * attribute.
   */
  sourceContext: SourceContext | null;

  // Extra metadata we parsed in the process
  meta?: SelectionMeta;

  // Boundaries in `text` that should not be split during lookup.
  noSplitMask?: number;
};

export function scanText({
  startPosition,
  matchCurrency,
  maxLength,
}: {
  startPosition: CursorPosition<Text>;
  matchCurrency: boolean;
  maxLength?: number;
}): ScanTextResult | null {
  const { offsetNode: startNode, offset: startOffset } = startPosition;

  // Get the ancestor for all inline nodes we intend to traverse
  let inlineScope: Node = startNode.parentNode || startNode;
  while (
    inlineScope.nodeType === Node.ELEMENT_NODE &&
    isEffectiveInline(inlineScope as Element) &&
    inlineScope.parentNode
  ) {
    inlineScope = inlineScope.parentNode;
  }

  // If we started inside an <rp> element, bail.
  //
  // <rp> elements are `display: none` via a UA stylesheet and are really only
  // supposed to contain parentheses and so on. It's very unlikely we'll ever
  // find useful text inside them.
  if (startNode.parentElement?.closest('rp')) {
    return null;
  }

  // When traversing, we generally want to skip the content in <rt> and <rp>
  // elements.
  //
  // If we started in an <rt> element, however, we want to include the <rt>
  // content of any <ruby> elements we visit and _not_ the base text content.
  //
  // In fact, it's even more complicated due to fact that <ruby> can be
  // nested. This is pretty rare, but it's probably fair to say that we
  // generally want to only read <rt> content at the same level of nesting.
  const rtLevel = getRtLevel(startNode);

  // Set up our filter for which nodes to include in our output text
  let includeNodeText: (node: Node) => node is Text;
  if (rtLevel > 0) {
    includeNodeText = (node): node is Text => {
      if (!isVisibleTextNode(node)) {
        return false;
      }

      if (!node.parentElement?.closest('ruby')) {
        return true;
      }

      return getRtLevel(node) === rtLevel;
    };
  } else {
    includeNodeText = (node): node is Text =>
      isVisibleTextNode(node) && !node.parentElement?.closest('rp, rt');
  }

  // Setup a node iterator starting at the current node
  const nodeIterator = document.createNodeIterator(
    inlineScope,
    // We need to include elements simply so we can detect empty ruby parts
    NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT
  );

  const sourceContext: RawSourceContext = {
    prelude: [],
    source: [],
    sourceOffset: 0,
    baseOffset: 0,
  };

  // The prelude and source builders share one tracker. The text node before
  // the start node goes to the prelude, so a break can fall between the two.
  const breakTracker = new BreakTracker();
  const preludeBuilder = new SourceContextBuilder(
    sourceContext.prelude,
    rtLevel,
    breakTracker
  );

  do {
    const { referenceNode } = nodeIterator;
    if (referenceNode === startNode) {
      break;
    }

    preludeBuilder.add(referenceNode);
  } while (nodeIterator.nextNode());

  if (nodeIterator.referenceNode !== startNode) {
    console.error('Could not find node in tree', startNode);
    return null;
  }

  // Look for start, skipping any initial whitespace
  let node: Text | null = startNode;
  let offset = startOffset;
  do {
    if (includeNodeText(node)) {
      const nodeText = node.data.substring(offset);
      const textStart = nodeText.search(/\S/);
      if (textStart !== -1) {
        offset += textStart;
        break;
      }
    }

    preludeBuilder.add(node);

    // Curiously with our synthesized text nodes, the next node can sometimes
    // be the same node. We only tend to reach that case, however, when our
    // offset corresponds to the end of the text so we just detect that case
    // earlier on and don't bother checking it here.
    let nextNode = nodeIterator.nextNode() as Text | Element | null;
    while (nextNode && nextNode.nodeType !== Node.TEXT_NODE) {
      preludeBuilder.add(nextNode);
      nextNode = nodeIterator.nextNode() as Text | Element | null;
    }
    node = nextNode as Text | null;

    // Don't traverse block siblings
    if (!inlineScope.contains(node)) {
      node = null;
      break;
    }

    offset = 0;
  } while (node);

  if (!node) {
    return null;
  }

  // Add any break before the start node to the prelude. If the source builder
  // added it, the source would start with the break. Then `sourceOffset` would
  // be off by one.
  preludeBuilder.addBreakIfNeeded(node);

  // If we are in the same ruby as our prelude context, then inherit that
  // context.
  let sourceBuilder: SourceContextBuilder;
  const rubyElement = getOutermostRuby(node);

  if (preludeBuilder.inSameRubyElement(rubyElement)) {
    sourceBuilder = SourceContextBuilder.InheritExistingRubyContext(
      sourceContext.source,
      preludeBuilder
    );
    sourceContext.inTranscription = rtLevel > 0;
    sourceContext.sourceOffset =
      sourceBuilder.getRubyOffset(sourceContext.inTranscription) + offset;
    // The sentence only reads base text. For a lookup in an <rt>, point at the
    // base span that <rt> annotates.
    sourceContext.baseOffset = sourceContext.inTranscription
      ? sourceBuilder.getRtBaseOffset()
      : sourceContext.sourceOffset;
  } else if (rubyElement) {
    preludeBuilder.flush();
    sourceContext.sourceOffset = offset;
    // This is the first text of the ruby. If it's in an <rt>, that <rt> comes
    // before its base text, so we can't pair them. Point at the start of the
    // ruby base instead.
    sourceContext.baseOffset = rtLevel > 0 ? 0 : offset;
    sourceBuilder = new SourceContextBuilder(
      sourceContext.source,
      rtLevel,
      breakTracker
    );
  } else {
    preludeBuilder.flush();
    if (offset > 0) {
      preludeBuilder.add(node, 0, offset);
    }
    sourceBuilder = new SourceContextBuilder(
      sourceContext.source,
      rtLevel,
      breakTracker
    );
  }

  const result: ScanTextResult = {
    text: '',
    textRange: [],
    sourceContext: null,
  };
  let noSplitMask = 0;
  const noSplitState = {
    hasOpenRtSegment: false,
    rtElement: null as Element | null,
  };

  let textDelimiter = nonJapaneseChar;

  // Look for range ends
  do {
    sourceBuilder.add(node, offset);

    const nodeText = node.data.substring(offset);
    let textEnd = nodeText.search(textDelimiter);

    // Check if we are looking at a special string that accepts a different
    // range of characters.
    if (textDelimiter === nonJapaneseChar) {
      const currentText =
        result.text +
        nodeText.substring(0, textEnd === -1 ? undefined : textEnd);

      // Check if we should further expand the set of allowed characters in
      // order to recognize certain types of metadata-type strings (e.g. years
      // or floor space measurements).
      ({ textDelimiter, textEnd } = lookForMetadata({
        currentText,
        matchCurrency,
        nodeText,
        textDelimiter,
        textEnd,
      }));
    }

    if (typeof maxLength === 'number' && maxLength >= 0) {
      const maxEnd = maxLength - result.text.length;
      if (textEnd === -1) {
        // The >= here is important since it means that if the node has
        // exactly enough characters to reach the maxLength then we will
        // stop walking the tree at this point.
        textEnd = node.data.length - offset >= maxEnd ? maxEnd : -1;
      } else {
        textEnd = Math.min(textEnd, maxEnd);
      }
    }

    if (textEnd === 0) {
      // There are no characters here for us.
      break;
    } else if (textEnd !== -1) {
      // The text node has disallowed characters mid-way through so
      // return up to that point.
      const textToAppend = nodeText.substring(0, textEnd);
      noSplitMask = addNoSplitRanges({
        noSplitMask,
        noSplitState,
        node,
        text: textToAppend,
        outputOffset: result.text.length,
      });
      result.text += textToAppend;
      result.textRange.push({ node, start: offset, end: offset + textEnd });
      break;
    }

    // The whole text node is allowed characters, keep going.
    noSplitMask = addNoSplitRanges({
      noSplitMask,
      noSplitState,
      node,
      text: nodeText,
      outputOffset: result.text.length,
    });
    result.text += nodeText;
    result.textRange.push({ node, start: offset, end: node.data.length });

    let crossedBlockBoundary = false;
    let nextNode = nodeIterator.nextNode() as Text | Element | null;
    while (nextNode && !includeNodeText(nextNode)) {
      if (
        nextNode.nodeType === Node.ELEMENT_NODE &&
        isBlockBoundary(nextNode as Element)
      ) {
        crossedBlockBoundary = true;
      }
      sourceBuilder.add(nextNode);
      nextNode = nodeIterator.nextNode() as Text | Element | null;
    }
    node = nextNode as Text | null;

    offset = 0;
    if (
      node &&
      (crossedBlockBoundary ||
        (node.parentNode !== inlineScope &&
          !isEffectiveInline(node.parentElement)))
    ) {
      break;
    }
  } while (node);

  // Check if we didn't find any suitable characters
  if (!result.textRange!.length) {
    return null;
  }

  // Continue adding source context after the found text
  let nextNode: Text | Element | null = node;
  while (nextNode) {
    nextNode = nodeIterator.nextNode() as Text | Element | null;
    if (nextNode) {
      sourceBuilder.add(nextNode);
    }
  }
  sourceBuilder.flush();

  result.sourceContext = buildSourceContext(sourceContext, result.text.length);
  result.meta = extractGetTextMetadata({ text: result.text, matchCurrency });
  assertNoSplitMaskLength(result.text.length);
  if (noSplitMask) {
    result.noSplitMask = noSplitMask;
  }

  return result;
}

function addNoSplitRanges({
  noSplitMask,
  noSplitState,
  node,
  text,
  outputOffset,
}: {
  noSplitMask: number;
  noSplitState: { hasOpenRtSegment: boolean; rtElement: Element | null };
  node: Text;
  text: string;
  outputOffset: number;
}): number {
  const rtElement = node.parentElement?.closest('rt');
  if (!text.length || !rtElement) {
    noSplitState.hasOpenRtSegment = false;
    noSplitState.rtElement = null;
    return noSplitMask;
  }

  if (
    outputOffset > 0 &&
    noSplitState.hasOpenRtSegment &&
    noSplitState.rtElement === rtElement &&
    !text.startsWith('・')
  ) {
    // Continue a no-split segment that started in a previous adjacent text
    // node within the same <rt>.
    noSplitMask = addNoSplitPoint(noSplitMask, outputOffset - 1);
  }

  // Treat all content in <rt> as indivisible except around center dots.
  //
  // That is, "あ・い" becomes two indivisible segments, "あ" and "い".
  let segmentStart = 0;
  while (segmentStart < text.length) {
    const dotOffset = text.indexOf('・', segmentStart);
    const segmentEnd = dotOffset === -1 ? text.length : dotOffset;
    if (segmentEnd > segmentStart) {
      noSplitMask = addRangeToNoSplitMask(
        noSplitMask,
        outputOffset + segmentStart,
        outputOffset + segmentEnd
      );
    }

    if (dotOffset === -1) {
      noSplitState.hasOpenRtSegment = segmentEnd > segmentStart;
      noSplitState.rtElement = rtElement;
      break;
    }

    noSplitState.hasOpenRtSegment = false;
    noSplitState.rtElement = rtElement;
    segmentStart = dotOffset + 1;
  }
  return noSplitMask;
}

// ----------------------------------------------------------------------------
//
// DOM helpers
//
// ----------------------------------------------------------------------------

function isEffectiveInline(element: Element | null): boolean {
  return (
    !!element &&
    // We always treat <rb> and <ruby> tags as inline regardless of the styling
    // since sites like renshuu.org do faux-ruby styling where they give these
    // elements styles like 'display: table-row-group'.
    //
    // We also make an exception for <span> because pdf.js uses
    // absolutely-positioned (and hence `display: block`) spans to lay out
    // characters in vertical text.
    //
    // Furthermore, we treat inline-block as inline because YouTube puts
    // okurigana in a separate inline-block span when using ruby.
    //
    // Finally, if an element's parent is inline-block, then the element will
    // still be laid out "inline" so we allow that too (and that appears to be
    // used by Kanshudo at least).
    //
    // Elements with `display: contents` don't generate a box at all so their
    // children are laid out as part of the parent's flow.
    (['RB', 'RUBY', 'SPAN'].includes(element.tagName) ||
      [
        'inline',
        'inline-block',
        'inline-flex',
        'inline-grid',
        'ruby',
        'ruby-base',
        'ruby-text',
        'contents',
      ].includes(getComputedStyle(element).display!) ||
      (!!element.parentElement &&
        getComputedStyle(element.parentElement)?.display === 'inline-block'))
  );
}

function isBlockBoundary(element: Element): boolean {
  // BreakTracker calls this on the ancestors of every text node, so check
  // isEffectiveInline() first. It returns early for <ruby>, <rb> and <span>
  // without reading styles. Most ancestors are inline, so this also skips most
  // checkVisibility() calls.
  return (
    !['RP', 'RT'].includes(element.tagName) &&
    !isEffectiveInline(element) &&
    element.checkVisibility()
  );
}

function isLineBreak(element: Element): boolean {
  return element.tagName === 'BR' && element.checkVisibility();
}

function isVisibleTextNode(node: Node): node is Text {
  const parent = node.parentElement;
  return (
    node.nodeType === Node.TEXT_NODE &&
    (!parent || !parent.isConnected || isVisibleElement(parent))
  );
}

function isVisibleElement(element: Element): boolean {
  const options = { opacityProperty: true, visibilityProperty: true };
  if (element.checkVisibility(options)) {
    return true;
  }

  // display: contents elements don't generate a box so checkVisibility()
  // reports false for them even when their text is visible.
  //
  // In that case, check the nearest ancestor that does generate a box (which
  // also covers ancestors that are display: none, transparent etc.) and use
  // the element's own computed visibility since that is an inherited property.
  const { display, visibility } = getComputedStyle(element);
  if (display !== 'contents') {
    return false;
  }

  if (visibility === 'hidden' || visibility === 'collapse') {
    return false;
  }

  let boxAncestor = getParentOrShadowHost(element);
  while (boxAncestor && getComputedStyle(boxAncestor).display === 'contents') {
    boxAncestor = getParentOrShadowHost(boxAncestor);
  }

  return !boxAncestor || boxAncestor.checkVisibility({ opacityProperty: true });
}

// ----------------------------------------------------------------------------
//
// Ruby helpers
//
// ----------------------------------------------------------------------------

function getRtLevel(node: Node): number {
  const element =
    node.nodeType === Node.ELEMENT_NODE
      ? (node as Element)
      : node.parentElement;
  const rtParent = element?.closest('rt');
  if (!rtParent) {
    return 0;
  }

  return getRubyLevel(rtParent);
}

function getRubyLevel(node: Node): number {
  let level =
    node.nodeType === Node.ELEMENT_NODE && (node as Element).tagName === 'RUBY'
      ? 1
      : 0;

  let rubyAncestor = node.parentElement?.closest('ruby');
  while (rubyAncestor) {
    level++;
    rubyAncestor = rubyAncestor.parentElement?.closest('ruby');
  }

  return level;
}

function getOutermostRuby(node: Node): HTMLElement | null {
  let result: HTMLElement | null = null;

  let rubyAncestor = (
    node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement
  )?.closest('ruby');

  while (rubyAncestor) {
    result = rubyAncestor;
    rubyAncestor = rubyAncestor.parentElement?.closest('ruby');
  }

  return result;
}

// ----------------------------------------------------------------------------
//
// Source context helpers
//
// ----------------------------------------------------------------------------

/**
 * Detects breaks in the source context, so that a sentence doesn't run across
 * a block boundary.
 *
 * A break separates two visible text nodes that sit in different blocks or
 * have a visible block element between them. Like the lookup, we don't stop at
 * a <br>. pdf.js puts one after each line of its text layer, and in vertical
 * text that can be after every character.
 */
class BreakTracker {
  #lastBlock: Element | null = null;
  #seenText = false;
  // A block element has come up since the last text node.
  #pendingBreak = false;

  /**
   * Returns true if a break separates `node` from the previous visible text
   * node. Pass nodes in document order.
   */
  crossesBreak(node: Node): boolean {
    if (node.nodeType === Node.ELEMENT_NODE) {
      const element = node as Element;
      // Treat a visible block element as a break. Otherwise an empty block or
      // an <hr> between two text nodes wouldn't split them.
      if (isBlockBoundary(element)) {
        this.#pendingBreak = true;
      }
      return false;
    }

    if (!isVisibleTextNode(node)) {
      return false;
    }

    const block = getNearestBlock(node);
    const crossed =
      this.#seenText && (this.#pendingBreak || block !== this.#lastBlock);
    this.#lastBlock = block;
    this.#seenText = true;
    this.#pendingBreak = false;
    return crossed;
  }
}

function getNearestBlock(node: Node): Element | null {
  let element = node.parentElement;
  while (element && !isBlockBoundary(element)) {
    element = element.parentElement;
  }
  return element;
}

class SourceContextBuilder {
  #target: Array<RawSourcePart> = [];
  #preferredRtLevel: number;
  #breakTracker: BreakTracker;

  // Track our ruby state
  #rubyContext: {
    ruby: SourceRuby;
    rubyElement: HTMLElement;
    rtElement: HTMLElement | null;
    rtLevel: number;
  } | null = null;

  constructor(
    target: Array<RawSourcePart>,
    rtLevel: number,
    breakTracker: BreakTracker
  ) {
    this.#target = target;
    this.#preferredRtLevel = rtLevel;
    this.#breakTracker = breakTracker;
  }

  static InheritExistingRubyContext(
    target: Array<RawSourcePart>,
    other: SourceContextBuilder
  ) {
    const result = new SourceContextBuilder(
      target,
      other.#preferredRtLevel,
      other.#breakTracker
    );
    result.#rubyContext = other.#rubyContext;
    other.#rubyContext = null;
    return result;
  }

  flush() {
    if (this.#rubyContext) {
      this.#target.push(this.#rubyContext.ruby);
      this.#rubyContext = null;
    }
  }

  add(node: Node, offset: number = 0, end?: number) {
    this.addBreakIfNeeded(node);

    if (node.nodeType === Node.ELEMENT_NODE) {
      // Like a break, don't add a line break inside a ruby.
      if (
        isLineBreak(node as Element) &&
        !this.#rubyContext?.rubyElement.contains(node)
      ) {
        this.flush();
        this.#target.push(SOURCE_LINE_BREAK);
        return;
      }

      if (
        this.#rubyContext &&
        (node as Element).tagName === 'RT' &&
        getRtLevel(node) === this.#rubyContext.rtLevel
      ) {
        // Handle missing base span
        if (this.#rubyContext.rtElement) {
          this.#rubyContext.ruby.base.push('');
        }
        this.#rubyContext.ruby.transcription.push('');
        this.#rubyContext.rtElement = node as HTMLElement;
      }

      return;
    }

    if (!isVisibleTextNode(node)) {
      return;
    }

    const rubyElement = getOutermostRuby(node);

    // Case 1: Not inside a ruby
    if (!rubyElement) {
      this.flush();
      const text = node.data.substring(offset, end);
      const lines = text.split(/\r\n|[\r\n]/);
      if (lines.length > 1 && keepsNewlines(node)) {
        // Treat each newline as a break.
        lines.forEach((line, i) => {
          if (i > 0) {
            this.#target.push(SOURCE_BREAK);
          }
          this.#target.push(normalizeSourceContextText(line));
        });
      } else {
        this.#target.push(normalizeSourceContextText(text));
      }
      return;
    }

    // Case 2: Inside an <rp> element - ignore
    if (node.parentElement?.closest('rp')) {
      return;
    }

    const nodeRtLevel = getRtLevel(node);
    const textContent = normalizeSourceContextText(node.data);

    // Case 3: Inside ruby base text
    if (nodeRtLevel === 0) {
      if (!this.#rubyContext || this.#rubyContext.rubyElement !== rubyElement) {
        this.flush();

        const rubyLevel = getRubyLevel(node);
        const rtLevel =
          Math.min(this.#preferredRtLevel, rubyLevel) || rubyLevel;

        this.#rubyContext = {
          ruby: { base: [textContent], transcription: [] },
          rubyElement,
          rtElement: null,
          rtLevel,
        };
      } else if (this.#rubyContext.rtElement) {
        this.#rubyContext.ruby.base.push(textContent);
        this.#rubyContext.rtElement = null;
      } else {
        const last = this.#rubyContext.ruby.base.at(-1) || '';
        this.#rubyContext.ruby.base.splice(-1, 1, last + textContent);
      }
      return;
    }

    // Case 4: Inside ruby transcription text
    if (this.#rubyContext && nodeRtLevel !== this.#rubyContext.rtLevel) {
      // If we started inside an <rt> element but at a different level of
      // nesting, then we ignore this text.
      return;
    }

    const rtElement = node.parentElement!.closest('rt') as HTMLElement;
    if (!this.#rubyContext || this.#rubyContext.rubyElement !== rubyElement) {
      this.flush();
      this.#rubyContext = {
        ruby: { base: [''], transcription: [textContent] },
        rubyElement,
        rtElement,
        rtLevel: Math.min(nodeRtLevel, this.#preferredRtLevel) || nodeRtLevel,
      };
    } else if (this.#rubyContext.rtElement === rtElement) {
      const last = this.#rubyContext.ruby.transcription.at(-1) || '';
      this.#rubyContext.ruby.transcription.splice(-1, 1, last + textContent);
    } else {
      this.#rubyContext.ruby.transcription.push(textContent);
      this.#rubyContext.rtElement = rtElement;
    }
  }

  addBreakIfNeeded(node: Node) {
    // Don't add a break inside a ruby. Breaks there are rare. Adding one would
    // split the ruby into separate parts.
    if (this.#rubyContext?.rubyElement.contains(node)) {
      return;
    }

    if (this.#breakTracker.crossesBreak(node)) {
      this.flush();
      this.#target.push(SOURCE_BREAK);
    }
  }

  inSameRubyElement(other: HTMLElement | null) {
    return this.#rubyContext && this.#rubyContext.rubyElement === other;
  }

  getRubyOffset(inTranscription: boolean) {
    if (!this.#rubyContext) {
      return 0;
    }

    const parts = inTranscription
      ? this.#rubyContext.ruby.transcription
      : this.#rubyContext.ruby.base;
    return parts.reduce((sum, part) => sum + part.length, 0);
  }

  /**
   * Returns where the base span that the current <rt> annotates starts in the
   * ruby's base text.
   *
   * SourceRuby pairs `base[i]` with `transcription[i]`. If the ruby starts
   * with an <rt>, `base[0]` is empty and every later pair is off by one. If
   * the current <rt> has no base span, its `base` entry is empty too. In both
   * cases, we return 0, the start of the ruby base.
   */
  getRtBaseOffset(): number {
    if (!this.#rubyContext) {
      return 0;
    }

    const { base, transcription } = this.#rubyContext.ruby;
    const rtIndex = transcription.length - 1;
    if (!base[0] || !base[rtIndex]) {
      return 0;
    }

    return base.slice(0, rtIndex).reduce((sum, part) => sum + part.length, 0);
  }
}

// Returns true if the newlines in `node` show as line breaks, as in a
// <textarea> value or preformatted text.
function keepsNewlines(node: Text): boolean {
  // We scan a detached copy of a <textarea> value.
  if (!node.isConnected) {
    return true;
  }

  const parent = getParentOrShadowHost(node);
  return (
    !!parent &&
    ['pre', 'pre-wrap', 'pre-line', 'break-spaces'].includes(
      getComputedStyle(parent).whiteSpace
    )
  );
}

function normalizeSourceContextText(text: string) {
  return normalizeContext(collapseWhitespace(text))[0];
}

function collapseWhitespace(text: string) {
  // We could make this take the corresponding Text node and look at the
  // computed value of `white-space-collapse` and not collapse whitespaces if
  // it's set to `preserve` or `preserve-spaces` but since we don't currently
  // preserve newlines in text in any case (only a <br> becomes a newline in
  // the source sentence) it's hard to imagine a situation where that would
  // actually be useful. (If we preserved spaces, we could imagine poetry etc.
  // being relevant.)
  //
  // Also, although we read computed styles in some other places, in general
  // we prefer to avoid it in case we end up triggering a style flush.
  return text.replace(/[\r\n]/g, '').replace(/\s+/g, ' ');
}
