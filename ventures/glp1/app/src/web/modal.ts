import { useEffect, type RefObject } from 'react';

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

/**
 * Moves focus into an open modal container (onto `initialRef` unless focus is already inside),
 * traps Tab navigation within the container, optionally handles Escape, and restores focus
 * when the modal closes (if the opener is still connected and not inside an inert subtree).
 */
export function useModalFocus(
  active: boolean,
  containerRef: RefObject<HTMLElement | null>,
  initialRef: RefObject<HTMLElement | null>,
  options?: { onEscape?: () => void; respectExistingFocus?: boolean },
): void {
  const onEscape = options?.onEscape;
  const respectExistingFocus = options?.respectExistingFocus ?? false;
  useEffect(() => {
    if (!active || typeof document === 'undefined') return;
    const prev = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusInitial = () => {
      const container = containerRef.current;
      if (!container) return;
      if (respectExistingFocus && document.activeElement instanceof HTMLElement && container.contains(document.activeElement)) {
        return;
      }
      (initialRef.current ?? container).focus({ preventScroll: true });
    };
    focusInitial();
    // Re-assert on the next animation frame in case iOS keyboard dismissal stole focus during mount.
    const raf = window.requestAnimationFrame(focusInitial);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && onEscape) {
        e.preventDefault();
        onEscape();
        return;
      }
      if (e.key !== 'Tab') return;
      const container = containerRef.current;
      if (!container) return;
      const items = [...container.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (!items.length) {
        e.preventDefault();
        (initialRef.current ?? container).focus({ preventScroll: true });
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const cur = document.activeElement;
      if (e.shiftKey) {
        if (cur === first || !container.contains(cur)) {
          e.preventDefault();
          last.focus();
        }
      } else if (cur === last || !container.contains(cur)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKeyDown);
      if (prev && prev.isConnected && !prev.closest('[inert]')) {
        prev.focus({ preventScroll: true });
      }
    };
  }, [active, containerRef, initialRef, onEscape, respectExistingFocus]);
}
