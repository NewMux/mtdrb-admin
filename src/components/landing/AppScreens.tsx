import React from "react";
import { useTranslation } from "react-i18next";
import bag from "./assets/bag.webp";
import dune from "./assets/dune.webp";
import windows from "./assets/windows.webp";

// MTDRB GO's screens. The food screen, a coach's day and a gym's day are captures of the app
// (public/screens/app-*.webp). The others are drawn here in HTML after the brand guidelines'
// reference screens, with the same words and demo figures, and so are the pictures behind them.
// The page's footer says which is which: when there is a capture of one of these, use Capture
// for it too and correct that line.

/** Text on a screen: `home.app.<key>`. */
const useWords = () => {
  const { t } = useTranslation();
  return (key: string) => t(`home.app.${key}`);
};

type IconName = "back" | "check";
const ICON_PATHS: Record<IconName, string> = {
  back: "M15 4 7 12l8 8",
  check: "m4 13 5 5L20 6",
};
export const Icon: React.FC<{ name: IconName }> = ({ name }) => (
  <svg
    className={`go-icon ${name === "back" ? "go-icon-turns" : ""}`}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.6"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d={ICON_PATHS[name]} />
  </svg>
);

/**
 * An iPhone cut off by the line it stands on, with a drawn screen. `tall` is how many of the
 * screen's points show (a phone is 390 wide and 844 tall). The screen is a picture to a screen
 * reader, named by `label`.
 */
const Phone: React.FC<{ label: string; tall: number; art?: string; children: React.ReactNode }> = ({ label, tall, art, children }) => (
  <div className="go-phone-box">
    <div
      role="img"
      aria-label={label}
      className="go-phone"
      style={{ "--tall": tall } as React.CSSProperties}
    >
      <div aria-hidden="true">
        {art && <img className="go-phone-art" src={art} alt="" loading="lazy" />}
        <div className="go-phone-status">
          <span>9:41</span>
          <span>
            <svg viewBox="0 0 19 12" fill="currentColor">
              <rect x="0" y="8" width="3.2" height="4" rx=".8" />
              <rect x="5" y="5.6" width="3.2" height="6.4" rx=".8" />
              <rect x="10" y="3" width="3.2" height="9" rx=".8" />
              <rect x="15" y="0" width="3.2" height="12" rx=".8" />
            </svg>
            <svg viewBox="0 0 17 12" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
              <path d="M1.2 4.2a10.4 10.4 0 0 1 14.6 0M3.9 7a6.6 6.6 0 0 1 9.2 0" />
              <path d="M8.5 10.4h0" strokeWidth="2.4" />
            </svg>
            <svg viewBox="0 0 27 12" fill="currentColor">
              <rect x=".5" y=".5" width="23" height="11" rx="3.4" fill="none" stroke="currentColor" opacity=".45" />
              <rect x="2" y="2" width="20" height="8" rx="2.1" />
              <path d="M25 4v4c.8-.3 1.4-1.1 1.4-2S25.8 4.3 25 4Z" opacity=".5" />
            </svg>
          </span>
        </div>
        <div className="go-phone-island" />
        <div className="go-phone-body">{children}</div>
      </div>
    </div>
  </div>
);

/** The same iPhone with the app itself in it: a capture of the whole screen, status bar and all. */
const Capture: React.FC<{ screen: "member" | "trainer" | "team"; label: string; tall: number }> = ({ screen, label, tall }) => {
  const { t, i18n } = useTranslation();
  return (
    <div className="go-phone-box">
      <img
        className="go-phone"
        src={`/screens/app-${screen}${i18n.language === "ar" ? "-ar" : ""}.webp`}
        alt={t(`home.app.${label}`)}
        width={780}
        height={1688}
        loading="lazy"
        style={{ "--tall": tall } as React.CSSProperties}
      />
    </div>
  );
};

export const FoodScreen: React.FC = () => <Capture screen="member" label="screen_food" tall={780} />;
export const CoachScreen: React.FC = () => <Capture screen="trainer" label="screen_coach" tall={664} />;
export const GymScreen: React.FC = () => <Capture screen="team" label="screen_gym" tall={752} />;

/** A bar of ticks, `fill` percent of them lit. */
export const Ticks: React.FC<{ fill: number }> = ({ fill }) => (
  <div className="go-ticks" style={{ "--fill": `${fill}%` } as React.CSSProperties} aria-hidden="true" />
);

/** A row with something at each end, the plainest shape on these screens. */
const Row: React.FC<{ start: React.ReactNode; end: React.ReactNode; style?: React.CSSProperties }> = ({ start, end, style }) => (
  <div className="go-app-row" style={style}>
    <span>{start}</span>
    <span>{end}</span>
  </div>
);

const points = (value: number) => `calc(${value} * var(--u))`;

export const HomeScreen: React.FC = () => {
  const w = useWords();
  return (
    <Phone label={w("screen_home")} tall={690} art={bag}>
      <Row start={w("wednesday")} end={<span className="go-app-sand">{w("notifications")}</span>} />
      <p className="go-app-big" style={{ width: "min-content", marginTop: points(26), fontSize: points(84) }}>
        {w("boxing")}
      </p>
      <Row style={{ marginTop: "auto" }} start={w("boxing_time")} end={w("boxing_coach")} />
      <span className="go-app-pill" style={{ marginBlock: `${points(18)} ${points(28)}` }}>
        {w("details")}
      </span>
    </Phone>
  );
};

export const ChatScreen: React.FC = () => {
  const w = useWords();
  return (
    <Phone label={w("screen_chat")} tall={780}>
      <Row
        start={<span style={{ fontSize: points(29), fontWeight: 300 }}>{w("chat")}</span>}
        end={<span className="go-app-dim">{w("close")}</span>}
      />
      <div className="go-app-chat">
        <p>{w("chat_hello")}</p>
        <p className="go-app-said">{w("chat_ate")}</p>
        <p>{w("chat_meal")}</p>
        <p className="go-app-said">{w("add")}</p>
        <p>
          {w("chat_added")} <Icon name="check" />
        </p>
        <p className="go-app-said">{w("chat_lifted")}</p>
        <p>
          <Icon name="check" /> {w("chat_bench")}
          {"\n"}
          <Icon name="check" /> {w("chat_dips")}
          {"\n"}
          {w("chat_next")}
        </p>
      </div>
      <div className="go-app-chips">
        <span>{w("done")}</span>
        <span>{w("chip_press")}</span>
        <span>{w("chip_dips")}</span>
        <span>{w("chip_row")}</span>
      </div>
    </Phone>
  );
};

/** The way back, with where it leads or what is on now. */
const Back: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span className="go-app-lead">
    <Icon name="back" />
    {children}
  </span>
);

export const ClassScreen: React.FC = () => {
  const w = useWords();
  return (
    <Phone label={w("screen_class")} tall={664} art={windows}>
      <Row start={<Back>{w("class_when")}</Back>} end={w("class_length")} />
      <p className="go-app-big" style={{ marginTop: "auto", fontSize: points(74) }}>
        {w("class_name")}
      </p>
      <Row style={{ marginTop: points(16) }} start={w("class_coach")} end={w("class_places")} />
      <p className="go-app-dim go-app-small" style={{ marginTop: points(8) }}>
        {w("class_where")}
      </p>
      <span className="go-app-pill go-app-pill-sand" style={{ marginBlock: `${points(48)} ${points(32)}` }}>
        {w("book")}
      </span>
    </Phone>
  );
};

export const ProgressScreen: React.FC = () => {
  const w = useWords();
  return (
    <Phone label={w("screen_progress")} tall={664} art={dune}>
      <Row start={<Back>{w("progress")}</Back>} end="" />
      <p className="go-app-big" style={{ marginTop: "auto", fontSize: points(100) }}>
        {w("gold")}
      </p>
      <Row style={{ marginBlock: `${points(14)} ${points(16)}` }} start={w("season_xp")} end={w("season_left")} />
      <Ticks fill={67} />
      <p className="go-app-dim go-app-small" style={{ marginTop: points(8) }}>
        {w("season_next")}
      </p>
      <p className="go-app-dim go-app-small" style={{ marginTop: points(6) }}>
        {w("season_note")}
      </p>
      <span className="go-app-pill" style={{ marginBlock: `${points(20)} ${points(32)}` }}>
        {w("share_season")}
      </span>
    </Phone>
  );
};
