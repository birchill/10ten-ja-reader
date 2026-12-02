import type { FontFace, FontSize } from '../../common/content-config-params';
import { html } from '../../utils/builder';
import { classes } from '../../utils/classes';
import type { Point } from '../../utils/geometry';
import { getThemeClass } from '../../utils/themes';

import { getOrCreateEmptyContainer } from '../content-container';
import type { DisplayMode } from '../popup-state';
import { LookupPuckId } from '../puck';
import type { QueryResult } from '../query';

import { CopyOverlay } from './CopyOverlay/CopyOverlay';
import { Expandable } from './Expandable';
import { KanjiList } from './Kanji/KanjiList';
import { MetadataContainer } from './Metadata/MetadataContainer';
import { NameTable } from './Names/NameTable';
import { WordTable } from './Words/WordTable';
import { renderArrow } from './arrow';
import { appendCloseButton } from './close';
import type { CopyState } from './copy-state';
import { addFontStyles, removeFontStyles } from './font-styles';
import { mountPopupComponent, unmountPopupComponents } from './mount';
import { PopupOptionsProvider } from './options-context';
import { getPopupContainer } from './popup-container';
import popupStyles from './popup.css?inline';
import type { ShowPopupOptions } from './show-popup';
import { CopyDetails, UpdatingStatus, showCopyDetails } from './status';
import { onHorizontalSwipe } from './swipe';
import { TabBar, showWordsTab } from './tabs';

export function renderPopup(
  result: QueryResult | undefined,
  options: ShowPopupOptions
): HTMLElement | null {
  // We add most styles to the shadow DOM but it turns out that browsers don't
  // load @font-face fonts from the shadow DOM [1], so we need to add @font-face
  // definitions to the main document.
  //
  // [1] e.g see https://issues.chromium.org/issues/41085401
  if (!options.fontFace || options.fontFace === 'bundled') {
    addFontStyles();
  } else {
    removeFontStyles();
  }

  const host = options.container || getDefaultContainer();
  const windowElem = resetContainer({
    host,
    displayMode: options.displayMode,
    fontFace: options.fontFace || 'bundled',
    fontSize: options.fontSize || 'normal',
    popupStyle: options.popupStyle,
  });

  const resultToShow = result?.[options.dictToShow];
  const { meta, fxData } = options;

  const hasResult = result && (result.words || result.kanji || result.names);
  const showTabs =
    hasResult &&
    result.resultType !== 'db-unavailable' &&
    !result.title &&
    options.tabDisplay !== 'none';

  if (showTabs) {
    windowElem.dataset.tabSide = options.tabDisplay || 'top';
  }

  let content;
  const expandableProps = {
    expandShortcuts: options.expandShortcuts,
    isExpanded: options.isExpanded || !!result?.title,
    onExpandPopup: options.onExpandPopup,
    showKeyboardShortcut: options.displayMode === 'static',
  };

  switch (resultToShow?.type) {
    case 'kanji':
      content = (
        <Expandable {...expandableProps}>
          <KanjiList
            copyState={options.copyState}
            entries={resultToShow.data}
            kanjiReferences={options.kanjiReferences}
            onStartCopy={options.onStartCopy}
            playbackRef={options.kanjiStrokeAnimationRef}
            playbackShortcuts={options.playbackShortcuts}
            showComponents={options.showKanjiComponents}
          />
        </Expandable>
      );
      break;

    case 'names':
      content = (
        <div>
          <NameTable
            entries={resultToShow.data}
            matchLen={resultToShow.matchLen}
            more={resultToShow.more}
            fxData={fxData}
            preferredUnits={options.preferredUnits}
            // Hide the meta if we have already shown it on the words tab.
            meta={result?.words ? undefined : meta}
            copyState={options.copyState}
            onStartCopy={options.onStartCopy}
            ttsPlayback={options.ttsPlayback}
            playbackShortcuts={options.playbackShortcuts}
          />
        </div>
      );
      break;

    case 'words':
      content = (
        <Expandable {...expandableProps}>
          <div>
            <WordTable
              config={{
                ...options,
                fx: options.fxData,
                readingOnly: !options.showDefinitions,
              }}
              copyState={options.copyState}
              entries={resultToShow.data}
              matchLen={resultToShow.matchLen}
              meta={options.meta}
              more={resultToShow.more}
              namePreview={result!.namePreview}
              onStartCopy={options.onStartCopy}
              playbackShortcuts={options.playbackShortcuts}
              title={result!.title}
              ttsPlayback={options.ttsPlayback}
            />
          </div>
        </Expandable>
      );
      break;

    default:
      if (!meta || (meta.type === 'currency' && !fxData)) {
        return null;
      }

      content = (
        <div>
          <MetadataContainer
            fxData={fxData}
            preferredUnits={options.preferredUnits}
            isCombinedResult={false}
            matchLen={0}
            meta={meta}
            metaonly
          />
        </div>
      );
      break;
  }

  const hasOverlay = showOverlay(options.copyState);
  if (hasOverlay) {
    windowElem.dataset.hasOverlay = 'true';
  }

  // Set copy styles
  switch (options.copyState.kind) {
    case 'active':
      windowElem.classList.add('-copy-active');
      break;

    case 'error':
      windowElem.classList.add('-copy-error');
      break;

    case 'finished':
      windowElem.classList.add('-copy-finished');
      break;
  }

  const statusBar = showCopyDetails(options.copyState) ? (
    <CopyDetails
      copyNextKey={options.copyNextKey}
      copyState={options.copyState}
      series={resultToShow?.type || 'words'}
    />
  ) : hasResult && result.resultType === 'db-updating' ? (
    <UpdatingStatus />
  ) : null;

  const contentContainer = <div class="content thin-scrollbars">{content}</div>;
  const overlayContainer = (
    <div
      class={classes(
        'tp:stacked tp:grow tp:overflow-hidden',
        // Only the copy overlay should size the grid while it is open. Keep
        // the blurred dictionary layer within the grid so its content can
        // scroll independently when the selected entry is brought into view.
        'tp:has-overlay:relative tp:has-overlay:min-h-0 tp:has-overlay:overflow-clip',
        'tp:has-overlay:[&>:first-child]:absolute',
        'tp:has-overlay:[&>:first-child]:inset-0',
        'tp:has-overlay:[&>:first-child]:[grid-area:auto]',
        'tp:has-overlay:[&>:first-child]:pointer-events-none',
        'tp:has-overlay:[&>:first-child]:starting:blur-none',
        'tp:has-overlay:[&>:first-child]:blur-[20px]',
        'tp:has-overlay:[&>:first-child]:[transition:filter_0.3s_ease-in-out]'
      )}
      data-type="overlay-container"
    >
      {statusBar ? (
        <div class="status-bar-wrapper">
          {contentContainer}
          {statusBar}
        </div>
      ) : (
        contentContainer
      )}
      {hasOverlay && (
        <div class="tp:flex">
          <CopyOverlay
            copyState={options.copyState}
            includeAllSenses={options.copy?.includeAllSenses !== false}
            includeLessCommonHeadwords={
              options.copy?.includeLessCommonHeadwords !== false
            }
            includePartOfSpeech={options.copy?.includePartOfSpeech !== false}
            kanjiReferences={options.kanjiReferences}
            onCancelCopy={options.onCancelCopy}
            onCopy={options.onCopy}
            result={resultToShow ? result : undefined}
            series={options.dictToShow}
            showKanjiComponents={options.showKanjiComponents}
            showRomaji={options.showRomaji}
          />
        </div>
      )}
    </div>
  );

  const { onClosePopup, closeShortcuts } = options;

  // The window is already in the document so Expandable can measure its
  // content before showPopup measures and positions the whole window.
  mountPopupComponent({
    popupHost: host,
    container: windowElem,
    vnode: (
      <PopupOptionsProvider
        fontSize={options.fontSize}
        interactive={options.interactive}
      >
        {showTabs && (
          <TabBar
            closeShortcuts={closeShortcuts}
            displayMode={options.displayMode}
            enabledTabs={{
              words: showWordsTab(result, !!meta),
              kanji: !!result.kanji,
              names: !!result.names,
            }}
            onClosePopup={onClosePopup}
            onShowSettings={options.onShowSettings}
            onSwitchDictionary={options.onSwitchDictionary}
            onTogglePin={options.onTogglePin}
            pinShortcuts={options.pinShortcuts}
            selectedTab={options.dictToShow}
          />
        )}
        {!showTabs && onClosePopup ? (
          <div class="close-button-wrapper">
            {overlayContainer}
            <div
              class="close"
              ref={(element) => {
                if (element) {
                  appendCloseButton(
                    element,
                    onClosePopup,
                    closeShortcuts || []
                  );
                }
              }}
            />
          </div>
        ) : (
          overlayContainer
        )}
      </PopupOptionsProvider>
    ),
  });

  const contentElement = windowElem.querySelector<HTMLElement>('.content')!;
  if (showTabs) {
    onHorizontalSwipe(contentElement, (direction) => {
      options.onSwitchDictionary?.(direction === 'left' ? 'prev' : 'next');
    });
  }

  // Scroll any selected items into view.
  //
  // We need to wait until after the popup has been positioned, however, as
  // otherwise we won't know if it's in view or not.
  requestAnimationFrame(() => {
    const selectedElem =
      contentElement.querySelector('[data-type="expandable"] .-selected') ||
      contentElement.querySelector('.-flash');
    selectedElem?.scrollIntoView({ block: 'nearest' });
  });

  return host;
}

function getDefaultContainer(): HTMLElement {
  const defaultContainer = getOrCreateEmptyContainer({
    id: 'tenten-ja-window',
    styles: popupStyles.toString(),
    // Make sure the popup container appears _before_ the puck container so that
    // we can assign them the same z-index and have the puck appear on top.
    //
    // In the top layer it's the order in which content is added that determines
    // what appears on top but, since we add our containers in document order,
    // this gets us the same result there too.
    before: LookupPuckId,
    legacyIds: ['rikaichamp-window'],
    onBeforeRemove: unmountPopupComponents,
  });

  // Make sure our popup doesn't get inverted by Wikipedia's (experimental) dark
  // mode.
  if (document.location.hostname.endsWith('wikipedia.org')) {
    defaultContainer.classList.add('mw-no-invert');
    defaultContainer.style.filter = 'inherit';
  }

  return defaultContainer;
}

function resetContainer({
  host,
  displayMode,
  fontFace,
  fontSize,
  popupStyle,
}: {
  host: HTMLElement;
  displayMode: DisplayMode;
  fontFace: FontFace;
  fontSize: FontSize;
  popupStyle: string;
}): HTMLElement {
  unmountPopupComponents(host);

  const container = html('div', { class: 'container' });
  const windowDiv = html('div', { class: 'window', 'data-type': 'window' });
  container.append(windowDiv);

  // Set initial and interactive status
  container.classList.toggle('ghost', displayMode === 'ghost');
  container.classList.toggle('interactive', displayMode !== 'static');
  container.classList.toggle('pinned', displayMode === 'pinned');

  // Set theme
  windowDiv.classList.add(getThemeClass(popupStyle));

  // Font face
  if (fontFace === 'bundled') {
    windowDiv.classList.add('bundled-fonts');
  } else {
    windowDiv.classList.add('system-fonts');
  }

  // Font size
  windowDiv.classList.add(`font-${fontSize}`);

  if (host.shadowRoot) {
    host.shadowRoot.append(container);
  } else {
    host.append(container);
  }

  // Reset the container position and size so that we can consistently measure
  // the size of the popup.
  host.style.removeProperty('--tenten-left');
  host.style.removeProperty('--tenten-top');
  host.style.removeProperty('--tenten-max-width');
  host.style.removeProperty('--tenten-max-height');

  return windowDiv;
}

function showOverlay(copyState: CopyState): boolean {
  return (
    (copyState.kind === 'active' || copyState.kind === 'error') &&
    (copyState.mode === 'touch' || copyState.mode === 'mouse')
  );
}

export function renderPopupArrow(options: {
  direction: 'vertical' | 'horizontal';
  popupPos: Point;
  popupSize: { width: number; height: number };
  side: 'before' | 'after';
  target: Point;
  theme: string;
}) {
  const popupContainer = getPopupContainer();
  if (!popupContainer) {
    return;
  }

  // Check for cases where the popup overlaps the target element
  const { popupPos, popupSize, target } = options;
  if (options.direction === 'vertical') {
    if (options.side === 'before' && popupPos.y + popupSize.height > target.y) {
      return;
    } else if (options.side === 'after' && popupPos.y < target.y) {
      return;
    }
  } else {
    if (options.side === 'before' && popupPos.x + popupSize.width > target.x) {
      return;
    } else if (options.side === 'after' && popupPos.x < target.x) {
      return;
    }
  }

  renderArrow({ ...options, popupContainer, target });
}
