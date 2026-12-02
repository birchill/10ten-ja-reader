import { useLocale } from '../../common/i18n';

import { CrossIcon } from './icons';

export function CloseButton({
  onClosePopup,
  closeShortcuts,
}: {
  onClosePopup: () => void;
  closeShortcuts?: ReadonlyArray<string>;
}) {
  const { t } = useLocale();
  const label = t('popup_close_label');
  const title = closeShortcuts?.length
    ? `${label} (${closeShortcuts.join(' / ')})`
    : label;

  return (
    <div class="close">
      <button
        aria-label={label}
        title={title}
        class="close-button"
        type="button"
        onClick={(event) => {
          event.preventDefault();
          onClosePopup();
        }}
      >
        <CrossIcon />
      </button>
    </div>
  );
}
