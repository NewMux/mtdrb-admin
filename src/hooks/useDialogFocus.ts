import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const FIELD = 'input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled])';

// Dialogs open on top of each other (a confirmation over a form): only the
// most recently opened one handles the keyboard.
const openDialogs: HTMLElement[] = [];

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !el.hasAttribute("inert") && el.getClientRects().length > 0,
  );
}

/**
 * Keyboard behaviour for a modal dialog: focus moves into it when it opens
 * (the first field, else the first control), Tab and Shift+Tab stay inside it,
 * Escape asks it to close, and focus returns to whatever opened it when it does.
 * `lockScroll` keeps the page behind it still.
 */
export function useDialogFocus(ref: RefObject<HTMLElement>, isOpen: boolean, onEscape: () => void, lockScroll = true) {
  const close = useRef(onEscape);
  useEffect(() => {
    close.current = onEscape;
  });

  useEffect(() => {
    if (!isOpen) return;
    const root = ref.current;
    if (!root) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    openDialogs.push(root);
    if (lockScroll) document.body.style.overflow = "hidden";

    const moveIn = () => {
      if (root.contains(document.activeElement)) return;
      const target = root.querySelector<HTMLElement>(FIELD) ?? focusables(root)[0];
      target?.focus({ preventScroll: true });
    };
    // After the open animation has put the content in place.
    const timer = window.setTimeout(moveIn, 50);

    const onKeyDown = (event: KeyboardEvent) => {
      if (openDialogs[openDialogs.length - 1] !== root) return;
      if (event.key === "Escape" && !event.defaultPrevented) {
        // Once per press: closing this one must not close the one under it as well.
        event.preventDefault();
        close.current();
      }
      if (event.key !== "Tab") return;
      const items = focusables(root);
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!active || !root.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);

    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("keydown", onKeyDown);
      const index = openDialogs.lastIndexOf(root);
      if (index >= 0) openDialogs.splice(index, 1);
      if (openDialogs.length === 0) document.body.style.overflow = "";
      if (previous && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [isOpen, ref, lockScroll]);
}
