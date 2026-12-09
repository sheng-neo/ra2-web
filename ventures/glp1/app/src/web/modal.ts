import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

let lockCount = 0;
let savedScrollY = 0;

/**
 * Locks background page scrolling while any modal sheet or alert is open.
 * On iOS WKWebView, CSS `overscroll-behavior: contain` alone does not always prevent
 * rubber-band drags from scrolling the document underneath; fixing `body` at the saved
 * scroll offset guarantees the underlying page stays put when the sheet closes.
 */
export function useScrollLock(active: boolean): void {
  useEffect(() => {
    if (!active || typeof document === 'undefined') return;
    if (lockCount === 0) {
      savedScrollY = window.scrollY;
      document.documentElement.style.overflow = 'hidden';
      document.body.style.position = 'fixed';
      document.body.style.top = `-${savedScrollY}px`;
      document.body.style.left = '0';
      document.body.style.right = '0';
      document.body.style.overflow = 'hidden';
    }
    lockCount += 1;
    return () => {
      lockCount = Math.max(0, lockCount - 1);
      if (lockCount === 0) {
        document.documentElement.style.overflow = '';
        document.body.style.position = '';
        document.body.style.top = '';
        document.body.style.left = '';
        document.body.style.right = '';
        document.body.style.overflow = '';
        window.scrollTo(0, savedScrollY);
      }
    };
  }, [active]);
}

interface ModalEntry {
  id: number;
  layer: number;
  containerRef: RefObject<HTMLElement | null>;
  initialRef: RefObject<HTMLElement | null>;
  onEscapeRef: RefObject<(() => void) | undefined>;
  respectExistingFocusRef: RefObject<boolean>;
  focusInitialOnRevealRef: RefObject<boolean>;
  includeToastInTabRef: RefObject<boolean>;
  opener: HTMLElement | null;
}

let nextModalId = 0;
const modalStack: ModalEntry[] = [];
let pendingRestore: HTMLElement | null = null;
let pendingRestoreRaf: number | null = null;

function topModal(): ModalEntry | null {
  let top: ModalEntry | null = null;
  for (const entry of modalStack) {
    if (!top || entry.layer >= top.layer) top = entry;
  }
  return top;
}

function canFocusElement(el: HTMLElement | null): el is HTMLElement {
  if (!el || !el.isConnected) return false;
  if (typeof el.closest === 'function' && el.closest('[inert]')) return false;
  if (el.hasAttribute('disabled') || el.getAttribute('aria-disabled') === 'true') return false;
  return true;
}

function cancelPendingRestore(): void {
  pendingRestore = null;
  if (pendingRestoreRaf !== null && typeof window !== 'undefined') {
    window.cancelAnimationFrame(pendingRestoreRaf);
    pendingRestoreRaf = null;
  }
}

/**
 * Attempts to complete a deferred focus restoration after React removes `inert`
 * from the opener's subtree (for example when a local sheet closes and App re-renders).
 */
export function flushPendingFocusRestore(): void {
  if (!pendingRestore || typeof document === 'undefined') return;
  const target = pendingRestore;
  const top = topModal();
  if (top) {
    const container = top.containerRef.current;
    if (!container || !container.contains(target)) {
      cancelPendingRestore();
      return;
    }
  }
  if (!target.isConnected) {
    cancelPendingRestore();
    return;
  }
  if (canFocusElement(target)) {
    target.focus({ preventScroll: true });
    cancelPendingRestore();
  }
}

function scheduleFocusRestore(target: HTMLElement | null): void {
  cancelPendingRestore();
  if (!target || typeof document === 'undefined' || !target.isConnected) return;
  if (canFocusElement(target)) {
    target.focus({ preventScroll: true });
    return;
  }
  pendingRestore = target;
  queueMicrotask(flushPendingFocusRestore);
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    pendingRestoreRaf = window.requestAnimationFrame(() => {
      pendingRestoreRaf = null;
      flushPendingFocusRestore();
    });
  }
}

function isTabbableVisible(el: HTMLElement): boolean {
  if (el.hidden) return false;
  if (typeof el.closest === 'function' && el.closest('[inert]')) return false;
  if (el.offsetParent !== null || el === document.activeElement) return true;
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const style = window.getComputedStyle(el);
    return style.position === 'fixed' && style.display !== 'none' && style.visibility !== 'hidden';
  }
  return false;
}

function getFocusableItems(container: HTMLElement, includeToast: boolean): HTMLElement[] {
  const items = [...container.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(isTabbableVisible);
  if (includeToast && typeof document !== 'undefined') {
    for (const el of document.querySelectorAll<HTMLElement>('.toast button:not([disabled])')) {
      if (isTabbableVisible(el) && !items.includes(el)) items.push(el);
    }
  }
  return items;
}

function handleKeyDown(e: KeyboardEvent): void {
  const top = topModal();
  if (!top) return;
  if (e.key === 'Escape') {
    const onEscape = top.onEscapeRef.current;
    if (onEscape) {
      e.preventDefault();
      onEscape();
    }
    return;
  }
  if (e.key !== 'Tab') return;
  const container = top.containerRef.current;
  if (!container) return;
  const items = getFocusableItems(container, top.includeToastInTabRef.current);
  if (!items.length) {
    e.preventDefault();
    (top.initialRef.current ?? container).focus({ preventScroll: true });
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const cur = document.activeElement;
  const inCycle = cur instanceof HTMLElement && items.includes(cur);
  if (e.shiftKey) {
    if (cur === first || !inCycle) {
      e.preventDefault();
      last.focus();
    }
  } else if (cur === last || !inCycle) {
    e.preventDefault();
    first.focus();
  }
}

export interface ModalFocusOptions {
  onEscape?: () => void;
  respectExistingFocus?: boolean;
  /** Visual stacking layer: 1 = bottom sheet, 2 = triage alert, 3 = guide over alert. */
  layer?: number;
  /** When a higher modal closes and reveals this modal again, move focus to `initialRef`. */
  focusInitialOnReveal?: boolean;
  /** Allow Tab inside a layer-1 sheet to reach a visible non-inert toast button (e.g. Undo). */
  includeToastInTab?: boolean;
}

/**
 * Coordinates modal keyboard handling and focus across stacked modals:
 * - Captures the opener before React commits the modal (before `autoFocus` or `inert` moves focus).
 * - Only the top-most modal in the stack handles Tab and Escape.
 * - Restores focus to the opener (or revealed lower modal) after `inert` is cleared.
 */
export function useModalFocus(
  active: boolean,
  containerRef: RefObject<HTMLElement | null>,
  initialRef: RefObject<HTMLElement | null>,
  options?: ModalFocusOptions,
): void {
  const layer = options?.layer ?? 1;
  const onEscapeRef = useRef(options?.onEscape);
  onEscapeRef.current = options?.onEscape;
  const respectExistingFocusRef = useRef(options?.respectExistingFocus ?? false);
  respectExistingFocusRef.current = options?.respectExistingFocus ?? false;
  const focusInitialOnRevealRef = useRef(options?.focusInitialOnReveal ?? false);
  focusInitialOnRevealRef.current = options?.focusInitialOnReveal ?? false;
  const includeToastInTabRef = useRef(options?.includeToastInTab ?? false);
  includeToastInTabRef.current = options?.includeToastInTab ?? false;

  // Capture the opener synchronously during render before commit (autoFocus / inert).
  // Kept across StrictMode's simulated effect re-mount; cleared only when `active` becomes false.
  const committedActiveRef = useRef(false);
  const capturedOpenerRef = useRef<HTMLElement | null>(null);
  if (active && !committedActiveRef.current && typeof document !== 'undefined') {
    const cur = document.activeElement;
    if (cur instanceof HTMLElement && cur !== document.body && !containerRef.current?.contains(cur)) {
      capturedOpenerRef.current = cur;
    }
  }
  if (!active) {
    capturedOpenerRef.current = null;
  }

  useEffect(() => {
    if (!active || typeof document === 'undefined') return;
    committedActiveRef.current = true;
    cancelPendingRestore();
    const opener =
      capturedOpenerRef.current ??
      (document.activeElement instanceof HTMLElement &&
      document.activeElement !== document.body &&
      !containerRef.current?.contains(document.activeElement)
        ? document.activeElement
        : null);
    const entry: ModalEntry = {
      id: ++nextModalId,
      layer,
      containerRef,
      initialRef,
      onEscapeRef,
      respectExistingFocusRef,
      focusInitialOnRevealRef,
      includeToastInTabRef,
      opener,
    };
    const hadModals = modalStack.length > 0;
    modalStack.push(entry);
    if (!hadModals) window.addEventListener('keydown', handleKeyDown);

    const focusInitial = () => {
      if (topModal() !== entry) return;
      const container = containerRef.current;
      if (!container) return;
      if (
        respectExistingFocusRef.current &&
        document.activeElement instanceof HTMLElement &&
        container.contains(document.activeElement)
      ) {
        return;
      }
      (initialRef.current ?? container).focus({ preventScroll: true });
    };
    focusInitial();
    // Re-assert on the next animation frame in case iOS keyboard dismissal stole focus during mount.
    const raf = window.requestAnimationFrame(focusInitial);

    return () => {
      committedActiveRef.current = false;
      window.cancelAnimationFrame(raf);
      const idx = modalStack.indexOf(entry);
      if (idx !== -1) modalStack.splice(idx, 1);
      if (modalStack.length === 0) window.removeEventListener('keydown', handleKeyDown);

      const revealed = topModal();
      if (revealed) {
        if (revealed.focusInitialOnRevealRef.current) {
          scheduleFocusRestore(revealed.initialRef.current ?? revealed.containerRef.current);
        } else if (opener && revealed.containerRef.current?.contains(opener)) {
          scheduleFocusRestore(opener);
        } else {
          scheduleFocusRestore(revealed.initialRef.current ?? revealed.containerRef.current);
        }
      } else {
        scheduleFocusRestore(opener);
      }
    };
  }, [active, containerRef, initialRef, layer]);
}
