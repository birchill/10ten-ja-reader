import { h } from 'preact';

import type { ContentConfigParams } from '../../common/content-config-params';
import { html } from '../../utils/builder';

import type { SelectionMeta } from '../meta';

import { MetadataContainer } from './Metadata/MetadataContainer';
import { mountPopupComponent } from './mount';

export function renderMetadata({
  popupHost,
  ...props
}: {
  popupHost: Element;
  fxData: ContentConfigParams['fx'];
  preferredUnits: ContentConfigParams['preferredUnits'];
  isCombinedResult: boolean;
  matchLen: number;
  meta: SelectionMeta;
  metaonly?: boolean;
}): HTMLElement | null {
  if (props.meta.type === 'currency' && !props.fxData) {
    return null;
  }

  const container = html('div');
  mountPopupComponent({
    popupHost,
    container,
    vnode: h(MetadataContainer, { ...props }),
  });
  return container;
}
