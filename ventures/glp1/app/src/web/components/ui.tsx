import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../i18n';
import { useModalFocus, useScrollLock } from '../modal';
import { adjustLocalSheets, setUi, useUi } from '../store';

export function Sheet({ open, title, onClose, children, managed = false }: { open: boolean; title: string; onClose: () => void; children: ReactNode; managed?: boolean }) {
  const t = useT();
  const sheetRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!open || managed) return;
    adjustLocalSheets(1);
    return () => adjustLocalSheets(-1);
  }, [open, managed]);
  useScrollLock(open);
  useModalFocus(open, sheetRef, titleRef, { onEscape: onClose, respectExistingFocus: true, layer: 1, includeToastInTab: true });
  if (!open) return null;
  const content = (
    <div className="sheet-backdrop" onClick={onClose}>
      <div ref={sheetRef} className="sheet" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2 ref={titleRef} tabIndex={-1}>
            {title}
          </h2>
          <button type="button" className="icon-btn" aria-label={t('common.close')} onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>
  );
  const host = typeof document !== 'undefined' ? document.getElementById('modal-host') : null;
  return host ? createPortal(content, host) : content;
}

export function Toast() {
  const { toast } = useUi();
  const t = useT();
  return (
    <div className="toast-live" role="status" aria-live="polite" aria-atomic="true">
      {toast && (
        <div className="toast">
          <span>{t.ref(toast.msg)}</span>
          {toast.undo && (
            <button
              type="button"
              onClick={() => {
                toast.undo!();
                setUi({ toast: null });
              }}
            >
              {t('common.undo')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function Card({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <section className={`card ${className}`}>{children}</section>;
}

export function Chips<T extends string | number>({ options, value, onChange }: { options: { value: T; label: string }[]; value: T | null; onChange: (v: T) => void }) {
  return (
    <div className="chips">
      {options.map((o) => (
        <button key={String(o.value)} className={`chip ${o.value === value ? 'on' : ''}`} onClick={() => onChange(o.value)} type="button" aria-pressed={o.value === value}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

const pad = (n: number) => String(n).padStart(2, '0');

/** 给 datetime-local 输入框用的本地时间字符串。 */
export function toLocalInput(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromLocalInput(s: string): number {
  return new Date(s).getTime();
}
