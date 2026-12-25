import React, { useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

const VIEWS = ["dashboard", "members", "classes", "attendance", "billing"] as const;
type View = (typeof VIEWS)[number];

// Screenshots of this dashboard with its demo data, in dark mode (public/screens), at 2x and,
// for smaller windows, 1x. The Arabic ones end in -ar.
const WIDTH = 2880;
const HEIGHT = 1690;

/** The real web dashboard, one screen at a time. */
const DashboardTour: React.FC = () => {
  const { t, i18n } = useTranslation();
  const [view, setView] = useState<View>("dashboard");
  // Only the first screen is fetched until somebody goes near the tabs.
  const [near, setNear] = useState(false);
  const id = useId();
  const tabs = useRef<Partial<Record<View, HTMLButtonElement | null>>>({});
  const isRTL = i18n.language === "ar";

  const onKeyDown = (event: React.KeyboardEvent) => {
    const at = VIEWS.indexOf(view);
    const next = isRTL ? "ArrowLeft" : "ArrowRight";
    const previous = isRTL ? "ArrowRight" : "ArrowLeft";
    const to =
      event.key === next
        ? (at + 1) % VIEWS.length
        : event.key === previous
          ? (at - 1 + VIEWS.length) % VIEWS.length
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? VIEWS.length - 1
              : -1;
    if (to < 0) return;
    event.preventDefault();
    setView(VIEWS[to]);
    tabs.current[VIEWS[to]]?.focus();
  };

  return (
    <figure className="go-tour">
      <div
        role="tablist"
        aria-label={t("home.tour_label")}
        className="go-tabs"
        onKeyDown={onKeyDown}
        onFocus={() => setNear(true)}
        onPointerEnter={() => setNear(true)}
      >
        {VIEWS.map((item) => (
          <button
            key={item}
            ref={(element) => {
              tabs.current[item] = element;
            }}
            type="button"
            role="tab"
            id={`${id}-${item}`}
            aria-selected={view === item}
            aria-controls={`${id}-screen`}
            tabIndex={view === item ? 0 : -1}
            className="go-tab"
            onClick={() => setView(item)}
          >
            {t(`home.tour_${item}`)}
          </button>
        ))}
      </div>
      {/* On a phone the screen keeps a readable size and scrolls sideways, so it takes focus. */}
      <div role="tabpanel" id={`${id}-screen`} aria-labelledby={`${id}-${view}`} tabIndex={0} className="go-screen">
        <div className="go-screen-size">
          {VIEWS.filter((item) => near || item === view).map((item) => {
            const file = `/screens/${item}${isRTL ? "-ar" : ""}`;
            return (
              <img
                key={item}
                src={`${file}.webp`}
                srcSet={`${file}-1440.webp 1440w, ${file}.webp ${WIDTH}w`}
                sizes="(min-width: 1304px) 1240px, (min-width: 640px) calc(100vw - 64px), 720px"
                width={WIDTH}
                height={HEIGHT}
                loading="lazy"
                alt={t(`home.tour_${item}`)}
                aria-hidden={view !== item}
                data-shown={view === item}
              />
            );
          })}
        </div>
      </div>
      <figcaption>{t(`home.tour_caption_${view}`)}</figcaption>
    </figure>
  );
};

export default DashboardTour;
