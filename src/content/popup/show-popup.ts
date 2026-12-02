import type { MajorDataSeries } from '@birchill/jpdict-idb';
import type { RefObject } from 'preact';

import type {
  AccentDisplay,
  ContentConfigParams,
  FontFace,
  FontSize,
  PartOfSpeechDisplay,
} from '../../common/content-config-params';
import type { CopyType } from '../../common/copy-keys';
import type { ReferenceAbbreviation } from '../../common/refs';
import type { Box, Point } from '../../utils/geometry';
import { omit } from '../../utils/omit';

import type { SelectionMeta } from '../meta';
import type { DisplayMode } from '../popup-state';
import type { QueryResult } from '../query';
import { toScreenCoords } from '../scroll-offset';
import { isForeignObjectElement, isSvgDoc, isSvgSvgElement } from '../svg';
import type { TtsPlaybackHandle } from '../tts-playback-controller';

import type { KanjiStrokeAnimationHandle } from './Kanji/KanjiEntry';
import { type CopyState, hasCopyOverlay } from './copy-state';
import {
  type PopupPosition,
  type PopupPositionConstraints,
  type PopupPositionMode,
  getPopupPosition,
} from './popup-position';
import { renderPopup, renderPopupArrow } from './render-popup';

// There are a _lot_ of options here. Once we've converted the popup to Preact
// we should be able to move some of this state into component state.
export type ShowPopupOptions = {
  allowOverlap?: boolean;
  accentDisplay: AccentDisplay;
  bunproDisplay: boolean;
  closeShortcuts?: ReadonlyArray<string>;
  container?: HTMLElement;
  copyNextKey: string;
  copyState: CopyState;
  copy?: {
    includeAllSenses: boolean;
    includeLessCommonHeadwords: boolean;
    includePartOfSpeech: boolean;
  };
  dictToShow: MajorDataSeries;
  dictLang: string;
  displayMode: DisplayMode;
  fixedPosition?: PopupPositionConstraints;
  fixMinHeight?: boolean;
  fontFace?: FontFace;
  fontSize?: FontSize;
  fxData: ContentConfigParams['fx'];
  getCursorClearanceAndPos: () => { cursorClearance: Box; cursorPos?: Point };
  expandShortcuts?: ReadonlyArray<string>;
  interactive: boolean;
  isExpanded: boolean;
  isVerticalText: boolean;
  kanjiReferences: Array<ReferenceAbbreviation>;
  kanjiStrokeAnimationRef?: RefObject<KanjiStrokeAnimationHandle | null>;
  meta?: SelectionMeta;
  onCancelCopy?: () => void;
  onStartCopy?: StartCopyCallback;
  onCopy?: (copyType: CopyType) => void;
  onClosePopup?: () => void;
  onExpandPopup?: () => void;
  onShowSettings?: () => void;
  onSwitchDictionary?: (newDict: MajorDataSeries | 'next' | 'prev') => void;
  onTogglePin?: () => void;
  pinShortcuts?: ReadonlyArray<string>;
  playbackShortcuts?: ReadonlyArray<string>;
  pointerType: 'cursor' | 'puck';
  posDisplay: PartOfSpeechDisplay;
  positionMode: PopupPositionMode;
  popupStyle: string;
  preferredUnits: 'metric' | 'imperial';
  previousHeight?: number;
  safeArea: Box;
  showDefinitions: boolean;
  showPriority: boolean;
  showKanjiComponents?: boolean;
  showRomaji: boolean;
  switchDictionaryKeys: ReadonlyArray<string>;
  tabDisplay: 'top' | 'left' | 'right' | 'none';
  ttsPlayback?: TtsPlaybackHandle;
  waniKaniVocabDisplay: 'hide' | 'show-matches';
};

export type StartCopyCallback = (
  index: number,
  trigger: 'touch' | 'mouse'
) => void;

export function showPopup(
  result: QueryResult | undefined,
  options: ShowPopupOptions
): {
  popup: HTMLElement;
  size: { width: number; height: number };
  pos: Omit<PopupPosition, 'constrainWidth' | 'constrainHeight'>;
} | null {
  const popup = renderPopup(result, options);
  if (!popup) {
    return null;
  }

  const { cursorClearance, cursorPos } = options.getCursorClearanceAndPos();

  // Get the initial popup size

  let popupSize = getPopupDimensions(popup);

  // The overlay sizes the popup on its own, but the previous height is the
  // floor so a short overlay doesn't pull the window away from the pointer.

  let minHeight = 0;
  if (
    (options.fixMinHeight || hasCopyOverlay(options.copyState)) &&
    options.previousHeight &&
    popupSize.height < options.previousHeight
  ) {
    minHeight = popupSize.height = options.previousHeight;
  }

  // Get the popup position

  const popupPos = getPopupPosition({
    allowVerticalOverlap:
      options.allowOverlap || !!options.fixMinHeight || minHeight > 0,
    cursorClearance,
    cursorPos,
    fixedPosition: options.fixedPosition,
    interactive: options.interactive,
    isVerticalText: options.isVerticalText,
    positionMode: options.positionMode,
    popupSize,
    safeArea: options.safeArea,
    pointerType: options.pointerType,
  });

  //
  // Apply the popup position
  //

  if (minHeight && !popupPos.constrainHeight) {
    popup.style.setProperty('--tenten-min-height', `${minHeight}px`);
  }

  if (
    isSvgDoc(document) &&
    isSvgSvgElement(document.documentElement) &&
    isForeignObjectElement(popup.parentElement)
  ) {
    // Set the x/y attributes on the <foreignObject> wrapper after converting
    // to document space.
    const svg: SVGSVGElement = document.documentElement;
    const wrapper: SVGForeignObjectElement = popup.parentElement;
    wrapper.x.baseVal.value = popupPos.x;
    wrapper.y.baseVal.value = popupPos.y;
    const ctm = svg.getScreenCTM();
    if (ctm) {
      const transform = svg.createSVGTransformFromMatrix(ctm.inverse());
      wrapper.transform.baseVal.initialize(transform);
    }
  } else {
    popup.style.setProperty('--tenten-left', `${popupPos.x}px`);
    popup.style.setProperty('--tenten-top', `${popupPos.y}px`);

    if (popupPos.constrainWidth) {
      popup.style.setProperty(
        '--tenten-max-width',
        `${popupPos.constrainWidth}px`
      );
    } else {
      popup.style.removeProperty('--tenten-max-width');
    }

    if (popupPos.constrainHeight) {
      popup.style.setProperty(
        '--tenten-max-height',
        `${popupPos.constrainHeight}px`
      );
    }
  }

  //
  // Maybe add an arrow to it
  //
  // This needs to happen after positioning the popup so we can read back its
  // final size (after applying any edge case CSS rules) and determine if
  // there is room for the arrow or not.
  //

  const { direction, side } = popupPos;
  const showArrow =
    cursorPos &&
    (options.displayMode === 'hover' || options.displayMode === 'pinned') &&
    direction !== 'disjoint' &&
    side !== 'disjoint';

  // For interactive popups the CSS height cap applies to the content box.
  // Read back the full height so it can be used as the next overlay's floor.
  if (showArrow || (options.interactive && popupPos.constrainHeight)) {
    popupSize = getPopupDimensions(popup);
  }

  if (showArrow) {
    renderPopupArrow({
      direction,
      popupPos: toScreenCoords({ x: popupPos.x, y: popupPos.y }),
      popupSize,
      side,
      target: cursorPos,
      theme: options.popupStyle,
    });
  }

  return {
    popup,
    size: {
      width: popupPos.constrainWidth ?? popupSize.width,
      height: options.interactive
        ? popupSize.height
        : (popupPos.constrainHeight ?? popupSize.height),
    },
    pos: omit(popupPos, 'constrainWidth', 'constrainHeight'),
  };
}

function getPopupDimensions(hostElem: HTMLElement): {
  width: number;
  height: number;
} {
  // Measure the size of the inner window so that we don't include the padding
  // for the shadow
  const windowElem = hostElem.shadowRoot?.querySelector('.window');
  const width =
    (windowElem instanceof HTMLElement ? windowElem.offsetWidth : 0) || 200;
  let height = 0;
  if (windowElem instanceof HTMLElement) {
    // Avoid rounding away fractional CSS pixels for the height floor.
    // Standalone SVG still needs the size before the wrapper's transform.
    height = isSvgDoc(document)
      ? windowElem.offsetHeight
      : windowElem.getBoundingClientRect().height;
  }

  return { width, height };
}
