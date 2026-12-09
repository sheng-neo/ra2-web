import { useRef, type ReactNode } from 'react';
import { useT } from '../i18n';
import { useModalFocus, useScrollLock } from '../modal';
import { Card } from './ui';

export function ReadingRow({ title, onOpen }: { title: string; onOpen: () => void }) {
  return (
    <Card>
      <button
        type="button"
        className="card-btn row-link"
        onClick={(event) => {
          // Safari can leave focus on the page when a button is tapped.
          event.currentTarget.focus({ preventScroll: true });
          onOpen();
        }}
      >
        <h3>{title}</h3>
        <span className="muted" aria-hidden="true">›</span>
      </button>
    </Card>
  );
}

interface ReadingSheetProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  overAlert?: boolean;
  obscured?: boolean;
}

export function ReadingSheet({ title, onClose, children, overAlert = false, obscured = false }: ReadingSheetProps) {
  const t = useT();
  const sheetRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  useScrollLock(true);
  // Privacy sits between ordinary sheets (1) and alerts (2). The guide can open above an alert.
  useModalFocus(true, sheetRef, titleRef, { onEscape: onClose, layer: overAlert ? 3 : 1.5 });
  return (
    <div className={`sheet-backdrop ${overAlert ? 'over-alert' : 'privacy'}`} onClick={onClose} inert={obscured || undefined} aria-hidden={obscured || undefined}>
      <div ref={sheetRef} className="sheet guide" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2 ref={titleRef} tabIndex={-1}>{title}</h2>
          <button type="button" className="icon-btn" aria-label={t('common.close')} onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="sheet-body">
          {children}
          <button className="btn block guide-close" type="button" onClick={onClose}>
            {t('common.close')}
          </button>
        </div>
      </div>
    </div>
  );
}
