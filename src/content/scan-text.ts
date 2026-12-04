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
  SOURCE_CONTEXT_BREAK,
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
  };

  // The prelude and source builders share one tracker since a block can open
  // in the prelude and close in the source.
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
  } else if (rubyElement) {
    preludeBuilder.flush();
    sourceContext.sourceOffset = offset;
    sourceBuilder = new SourceContextBuilder(
      sourceContext.source,
      rtLevel,
      breakTracker
    );
  } else {
    preludeBuilder.flush();
    if (offset > 0) {
      preludeBuilder.add(new Text(node.data.substring(0, offset)));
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

function isEffectiveInline(element: Element | null): element is Element {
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
  return (
    !['RP', 'RT'].includes(element.tagName) &&
    element.checkVisibility() &&
    !isEffectiveInline(element)
  );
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
 * Detects where the source context crosses a block boundary or a line break,
 * so that we can avoid running a sentence across them.
 */
class BreakTracker {
  #openBlocks: Array<Element> = [];

  /**
   * Returns true if a visible block ended since the previous node. Also returns
   * true if `node` is a visible <br> or a visible block element.
   *
   * Pass nodes in document order, because the tracker remembers which blocks
   * are open between calls.
   */
  crossesBreak(node: Node): boolean {
    // A NodeIterator only visits the start of an element so we detect the end
    // of a block when we reach a node outside of it.
    let crossed = false;
    while (
      this.#openBlocks.length &&
      !this.#openBlocks.at(-1)!.contains(node)
    ) {
      this.#openBlocks.pop();
      crossed = true;
    }

    if (node.nodeType !== Node.ELEMENT_NODE) {
      return crossed;
    }

    const element = node as Element;
    if (element.tagName === 'BR') {
      return crossed || element.checkVisibility();
    }

    if (isBlockBoundary(element)) {
      this.#openBlocks.push(element);
      return true;
    }

    return crossed;
  }
}

class SourceContextBuilder {
  #target: Array<string | SourceRuby> = [];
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
    target: Array<string | SourceRuby>,
    rtLevel: number,
    breakTracker: BreakTracker
  ) {
    this.#target = target;
    this.#preferredRtLevel = rtLevel;
    this.#breakTracker = breakTracker;
  }

  static InheritExistingRubyContext(
    target: Array<string | SourceRuby>,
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

  add(node: Node, offset: number = 0) {
    this.addBreakIfNeeded(node);

    if (node.nodeType === Node.ELEMENT_NODE) {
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
      this.#target.push(
        normalizeSourceContextText(node.data.substring(offset))
      );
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
    // Skip the detached Text node we create for the text before the start
    // offset. It isn't inside any block so it would look like a block end.
    if (!node.parentNode) {
      return;
    }

    // Don't add a break inside a ruby. Breaks there are rare. Adding one would
    // split the ruby into separate parts.
    if (this.#rubyContext?.rubyElement.contains(node)) {
      return;
    }

    if (this.#breakTracker.crossesBreak(node)) {
      this.flush();
      this.#target.push(SOURCE_CONTEXT_BREAK);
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
}

function normalizeSourceContextText(text: string) {
  return normalizeContext(collapseWhitespace(text))[0];
}

function collapseWhitespace(text: string) {
  // We could make this take the corresponding Text node and look at the
  // computed value of `white-space-collapse` and not collapse whitespaces if
  // it's set to `preserve` or `preserve-spaces` but since we don't currently
  // preserve newlines in any case it's hard to imagine a situation where that
  // would actually be useful. (If we preserved spaces, we could imagine poetry
  // etc. being relevant.)
  //
  // Also, although we read computed styles in some other places, in general
  // we prefer to avoid it in case we end up triggering a style flush.
  return text.replace(/[\r\n]/g, '').replace(/\s+/g, ' ');
}
