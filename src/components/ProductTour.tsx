import React from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { useBusinessKind } from "../hooks/useBusinessKind";
import { useDialogFocus } from "../hooks/useDialogFocus";
import { useRTL } from "../hooks/useRTL";
import { cardPosition, tourSteps, visibleTarget, type Box, type TourStep } from "../utils/productTour";

interface Props {
  onClose: () => void;
  /** Opens or closes the phone's slide-in sidebar */
  onSidebar: (open: boolean) => void;
}

/** What Layout hands to the pages inside it. */
export interface TourOutletContext {
  startTour: () => void;
}

// The sidebar slides in for 300 ms on a phone; the target is followed until it settles.
const FOLLOW_MS = 600;

// Coach marks on the sidebar and the search box: one card at a time, next to what it is
// about. A dialog like any other for the keyboard: focus stays in it and Escape ends it.
export default function ProductTour({ onClose, onSidebar }: Props) {
  const { t } = useTranslation();
  const { kind } = useBusinessKind();
  const { isRTL } = useRTL();
  const [steps] = React.useState<TourStep[]>(() => tourSteps(kind));
  const [index, setIndex] = React.useState(0);
  const [box, setBox] = React.useState<Box | null>(null);
  const [cardSize, setCardSize] = React.useState({ width: 0, height: 0 });
  const cardRef = React.useRef<HTMLDivElement>(null);
  const callbacks = React.useRef({ onClose, onSidebar });
  callbacks.current = { onClose, onSidebar };
  const step = steps[index] as TourStep | undefined;
  useDialogFocus(cardRef, Boolean(step));

  React.useEffect(() => {
    if (!step) {
      callbacks.current.onClose();
      return;
    }
    callbacks.current.onSidebar(step.inSidebar);
    const measure = () => {
      const rect = visibleTarget(step)?.getBoundingClientRect();
      setBox(rect ? { top: rect.top, left: rect.left, width: rect.width, height: rect.height } : null);
      const card = cardRef.current;
      if (card) setCardSize({ width: card.offsetWidth, height: card.offsetHeight });
    };
    const started = performance.now();
    let frame = 0;
    const follow = () => {
      visibleTarget(step)?.scrollIntoView({ block: "nearest" });
      measure();
      if (performance.now() - started < FOLLOW_MS) frame = requestAnimationFrame(follow);
    };
    follow();
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", measure);
    };
  }, [step]);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") callbacks.current.onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      callbacks.current.onSidebar(false);
    };
  }, []);

  if (!step) return null;

  const view = { width: window.innerWidth, height: window.innerHeight };
  const position = box
    ? cardPosition(box, cardSize, view, { beside: step.inSidebar, isRTL })
    : { top: Math.max(12, (view.height - cardSize.height) / 2), left: Math.max(12, (view.width - cardSize.width) / 2) };
  const isLast = index === steps.length - 1;

  return createPortal(
    <div className="fixed inset-0 z-[70]" dir={isRTL ? "rtl" : "ltr"}>
      {box ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed rounded-lg ring-2 ring-blue-500"
          style={{
            top: box.top - 4,
            left: box.left - 4,
            width: box.width + 8,
            height: box.height + 8,
            boxShadow: "0 0 0 200vmax rgba(0, 0, 0, 0.45)",
          }}
        />
      ) : (
        <div aria-hidden="true" className="fixed inset-0 bg-black/45" />
      )}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby="tour-body"
        className="fixed w-80 max-w-[calc(100vw-1.5rem)] rounded-xl bg-white p-4 text-start shadow-2xl dark:bg-gray-800 dark:ring-1 dark:ring-white/10"
        style={position}
      >
        <p className="text-xs text-gray-600 dark:text-gray-400">{t("tour.stepOf", { current: index + 1, total: steps.length })}</p>
        <div aria-live="polite">
          <h2 id="tour-title" className="mt-1 text-base font-semibold text-gray-900 dark:text-white">{t(`tour.steps.${step.id}.title`)}</h2>
          <p id="tour-body" className="mt-1 text-sm text-gray-700 dark:text-gray-300">{t(`tour.steps.${step.id}.body`)}</p>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t("tour.end")}</button>
          <div className="flex gap-2">
            {index > 0 && (
              <button type="button" className="btn btn-secondary" onClick={() => setIndex(index - 1)}>{t("tour.back")}</button>
            )}
            <button type="button" className="btn btn-primary" onClick={() => (isLast ? onClose() : setIndex(index + 1))}>
              {isLast ? t("tour.done") : t("tour.next")}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
