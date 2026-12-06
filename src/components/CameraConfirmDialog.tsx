import type { ReactNode } from 'react';
import type { DiscardDialogOption } from '../logic/discardGuard';

export interface CameraConfirmDialogProps {
  title: ReactNode;
  badge?: string;
  badgeVariant?: 'star' | 'danger' | 'accent';
  body: ReactNode;
  meta?: string;
  cancelLabel?: string;
  confirmLabel?: string;
  hintText: string;
  selectedOption: DiscardDialogOption;
  onSelectOption: (option: DiscardDialogOption) => void;
  onCancel: () => void;
  onConfirm: () => void;
}

export function CameraConfirmDialog({
  title,
  badge,
  badgeVariant = 'star',
  body,
  meta,
  cancelLabel = '取消',
  confirmLabel = '確定',
  hintText,
  selectedOption,
  onSelectOption,
  onCancel,
  onConfirm,
}: CameraConfirmDialogProps) {
  return (
    <div
      className="cam-confirm-mask"
      role="dialog"
      aria-modal="true"
      onPointerDown={(event) => event.stopPropagation()}
    >
      <div className="cam-confirm-box">
        <div className="cam-confirm-head">
          <span className="cam-confirm-head-left">{title}</span>
          {badge && (
            <span className={`cam-confirm-badge is-${badgeVariant}`}>
              {badge}
            </span>
          )}
        </div>

        <div className="cam-confirm-body">
          <div className="cam-confirm-text">{body}</div>
          {meta && <div className="cam-confirm-meta">{meta}</div>}
        </div>

        <div className="cam-confirm-options">
          <button
            type="button"
            className={`cam-confirm-opt ${selectedOption === 'cancel' ? 'active' : ''}`}
            onMouseEnter={() => onSelectOption('cancel')}
            onClick={onCancel}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`cam-confirm-opt ${selectedOption === 'confirm' ? 'active' : ''}`}
            onMouseEnter={() => onSelectOption('confirm')}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>

        <div className="cam-confirm-hint">{hintText}</div>
      </div>
    </div>
  );
}
