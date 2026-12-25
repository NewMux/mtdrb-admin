import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { FiMinus, FiPlus } from "react-icons/fi";
import { Icon } from "./AppScreens";

const SETS = 3;
const START = { reps: 10, weight: 40 };
const REPS = { step: 1, min: 1, max: 50 };
const WEIGHT = { step: 2.5, min: 0, max: 300 };

type Range = typeof REPS;

const Stepper: React.FC<{
  label: string;
  less: string;
  more: string;
  value: number;
  range: Range;
  onChange: (value: number) => void;
}> = ({ label, less, more, value, range, onChange }) => (
  <div className="go-stepper" role="group" aria-label={label}>
    <span aria-hidden="true">{label}</span>
    <button
      type="button"
      className="go-step"
      aria-label={less}
      disabled={value <= range.min}
      onClick={() => onChange(Math.max(range.min, value - range.step))}
    >
      <FiMinus size={22} strokeWidth={1.6} aria-hidden="true" />
    </button>
    <output className="go-stepper-value">{value}</output>
    <button
      type="button"
      className="go-step"
      aria-label={more}
      disabled={value >= range.max}
      onClick={() => onChange(Math.min(range.max, value + range.step))}
    >
      <FiPlus size={22} strokeWidth={1.6} aria-hidden="true" />
    </button>
  </div>
);

/** The app's set screen, working: change the reps or the weight, press Done. It saves nothing. */
const SetLogger: React.FC = () => {
  const { t } = useTranslation();
  const [reps, setReps] = useState(START.reps);
  const [weight, setWeight] = useState(START.weight);
  const [logged, setLogged] = useState<{ reps: number; weight: number }[]>([]);
  const finished = logged.length === SETS;

  // Done and Start again take each other's place, so whoever pressed one with a keyboard
  // is left on the other rather than nowhere.
  const button = useRef<HTMLButtonElement>(null);
  const pressed = useRef(false);
  useEffect(() => {
    if (pressed.current) button.current?.focus({ preventScroll: true });
  }, [finished]);

  const press = () => {
    pressed.current = true;
    if (finished) {
      setLogged([]);
      setReps(START.reps);
      setWeight(START.weight);
    } else {
      setLogged([...logged, { reps, weight }]);
    }
  };

  return (
    <div className="go-logger">
      <div className="go-logger-top">
        <h3>{t("home.app.leg_press")}</h3>
        <span>{t("home.app.set_of", { set: Math.min(logged.length + 1, SETS), total: SETS })}</span>
      </div>

      <div className="go-logger-count" aria-hidden="true">
        <span className="go-logger-number" dir="ltr">
          {reps}
        </span>
        <span className="go-logger-unit">
          {t("home.app.reps_unit")}
          <br />
          {t("home.app.weight_unit", { weight })}
        </span>
      </div>

      <div className="go-stack">
        <p className="go-logger-facts">
          <span>{t("home.app.last_time")}</span>
          <span>{t("home.app.plan")}</span>
        </p>
        <div>
          <Stepper
            label={t("home.app.reps")}
            less={t("home.app.fewer_reps")}
            more={t("home.app.more_reps")}
            value={reps}
            range={REPS}
            onChange={setReps}
          />
          <Stepper
            label={t("home.app.weight")}
            less={t("home.app.less_weight")}
            more={t("home.app.more_weight")}
            value={weight}
            range={WEIGHT}
            onChange={setWeight}
          />
        </div>
        <button
          ref={button}
          key={finished ? "again" : "done"}
          type="button"
          className={`go-button ${finished ? "go-button-line" : "go-button-sand"}`}
          onClick={press}
        >
          {finished ? t("home.demo_again") : t("home.app.done")}
        </button>
        <div className="go-logger-done" role="status">
          {logged.length > 0 && (
            <ul className="go-logger-list">
              {logged.map((set, i) => (
                <li key={i}>
                  <Icon name="check" />
                  {t("home.app.logged_set", set)}
                </li>
              ))}
            </ul>
          )}
          <p className="go-note">{finished ? t("home.demo_finished") : t("home.workouts_try")}</p>
        </div>
      </div>
    </div>
  );
};

export default SetLogger;
