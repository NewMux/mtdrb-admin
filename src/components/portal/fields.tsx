import React, { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { cmToFeet, feetToCm, lengthInUnits, lengthToCm, weightInUnits, weightToKg, type Units } from "../../utils/bodyUnits";
import { errorClass, inputClass, labelClass } from "./styles";

/** "" is null (left empty); text that is not a number is NaN, so a range check refuses it. */
function parseNumber(text: string): number | null {
  if (text.trim() === "") return null;
  // Arabic keyboards type Arabic-Indic digits and an Arabic decimal comma.
  const latin = text
    .trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[,٫]/g, ".");
  return latin === "." ? NaN : Number(latin);
}

interface NumberFieldProps {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  /** Turns the stored value into the number shown, and back. */
  toShown?: (value: number) => number;
  fromShown?: (value: number) => number;
  /** Changes when the unit does, so the text is written again in the new one. */
  unitKey?: string;
  unit?: string;
  hint?: string;
  error?: string | null;
  disabled?: boolean;
  required?: boolean;
  whole?: boolean;
}

/**
 * A number kept as the person types it. `value` is the stored figure (always
 * metric): it is only rewritten when it is changed from outside or the unit
 * changes, so "72." and a converted "159.8" are never retyped under the cursor.
 */
export function NumberField({
  label, value, onChange, toShown = (v) => v, fromShown = (v) => v, unitKey = "", unit, hint, error, disabled, required, whole,
}: NumberFieldProps) {
  const id = useId();
  const show = (v: number | null) => (v === null || Number.isNaN(v) ? "" : String(toShown(v)));
  const [text, setText] = useState(() => show(value));
  const sent = useRef<{ value: number | null; unitKey: string }>({ value, unitKey });

  useEffect(() => {
    if (Object.is(sent.current.value, value) && sent.current.unitKey === unitKey) return;
    sent.current = { value, unitKey };
    setText(show(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- show() only depends on the unit, which unitKey stands for
  }, [value, unitKey]);

  const change = (next: string) => {
    setText(next);
    const typed = parseNumber(next);
    const stored = typed === null || Number.isNaN(typed) ? typed : fromShown(typed);
    sent.current = { value: stored, unitKey };
    onChange(stored);
  };

  return (
    <div>
      <label htmlFor={id} className={labelClass}>
        {label}
        {unit ? ` (${unit})` : ""}
      </label>
      <input
        id={id}
        type="text"
        inputMode={whole ? "numeric" : "decimal"}
        autoComplete="off"
        className={inputClass}
        value={text}
        onChange={(e) => change(e.target.value)}
        disabled={disabled}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? `${id}-note` : undefined}
      />
      {(error || hint) && (
        <p id={`${id}-note`} className={`mt-1 ${error ? errorClass : "text-xs text-gray-600 dark:text-gray-400"}`}>
          {error || hint}
        </p>
      )}
    </div>
  );
}

type MeasuredProps = Omit<NumberFieldProps, "toShown" | "fromShown" | "unitKey" | "unit"> & { units: Units };

export function WeightField({ units, ...props }: MeasuredProps) {
  const { t } = useTranslation();
  return (
    <NumberField
      {...props}
      unitKey={units}
      unit={units === "imperial" ? t("portal.units.lb") : t("portal.units.kg")}
      toShown={(kg) => weightInUnits(kg, units)}
      fromShown={(v) => weightToKg(v, units)}
    />
  );
}

export function LengthField({ units, ...props }: MeasuredProps) {
  const { t } = useTranslation();
  return (
    <NumberField
      {...props}
      unitKey={units}
      unit={units === "imperial" ? t("portal.units.in") : t("portal.units.cm")}
      toShown={(cm) => lengthInUnits(cm, units)}
      fromShown={(v) => lengthToCm(v, units)}
    />
  );
}

/** A height: centimetres, or feet and inches together. */
export function HeightField({ units, value, onChange, label, error, ...rest }: MeasuredProps) {
  const { t } = useTranslation();
  const split = value === null || Number.isNaN(value) ? null : cmToFeet(value);
  // The two boxes as typed; the height exists once there are feet.
  const [feet, setFeet] = useState<number | null>(split?.feet ?? null);
  const [inches, setInches] = useState<number | null>(split?.inches ?? null);
  const sent = useRef(value);
  useEffect(() => {
    if (Object.is(sent.current, value)) return;
    sent.current = value;
    const next = value === null || Number.isNaN(value) ? null : cmToFeet(value);
    setFeet(next?.feet ?? null);
    setInches(next?.inches ?? null);
  }, [value]);

  if (units !== "imperial") {
    return <NumberField {...rest} label={label} value={value} onChange={onChange} error={error} unit={t("portal.units.cm")} />;
  }
  const change = (nextFeet: number | null, nextInches: number | null) => {
    setFeet(nextFeet);
    setInches(nextInches);
    const cm = nextFeet === null ? (nextInches === null ? null : NaN) : feetToCm(nextFeet, nextInches ?? 0);
    sent.current = cm;
    onChange(cm);
  };
  return (
    <fieldset>
      <legend className="sr-only">{label}</legend>
      <div className="grid grid-cols-2 gap-3">
        <NumberField {...rest} whole label={label} unit={t("portal.units.ft")} value={feet} onChange={(v) => change(v, inches)} />
        <NumberField {...rest} whole label={t("portal.units.inches")} value={inches} onChange={(v) => change(feet, v)} />
      </div>
      {error && <p className={`mt-1 ${errorClass}`}>{error}</p>}
    </fieldset>
  );
}

export interface Choice<T extends string> {
  value: T;
  label: string;
  hint?: string;
  icon?: React.ReactNode;
}

interface ChoiceProps<T extends string> {
  legend: string;
  hideLegend?: boolean;
  choices: ReadonlyArray<Choice<T>>;
  columns?: 1 | 2;
  hint?: string;
}

const choiceClass = (on: boolean) =>
  `flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-start transition-colors focus-within:ring-2 focus-within:ring-blue-500 ${
    on
      ? "border-blue-600 bg-blue-50 dark:border-blue-400 dark:bg-blue-950"
      : "border-gray-300 bg-white hover:border-blue-400 dark:border-gray-600 dark:bg-gray-800 dark:hover:border-blue-500"
  }`;

function ChoiceText({ choice }: { choice: Choice<string> }) {
  return (
    <>
      {choice.icon && <span className="mt-0.5 shrink-0 text-blue-600 dark:text-blue-300" aria-hidden="true">{choice.icon}</span>}
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium text-gray-900 dark:text-white">{choice.label}</span>
        {choice.hint && <span className="mt-0.5 block text-xs text-gray-600 dark:text-gray-300">{choice.hint}</span>}
      </span>
    </>
  );
}

/** One of a few cards (native radio buttons, so arrow keys and screen readers work as usual). */
export function ChoiceCards<T extends string>({
  legend, hideLegend, choices, columns = 1, hint, value, onChange,
}: ChoiceProps<T> & { value: T | null; onChange: (value: T) => void }) {
  const name = useId();
  return (
    <fieldset>
      <legend className={hideLegend ? "sr-only" : labelClass}>{legend}</legend>
      <div className={`grid gap-2 ${columns === 2 ? "sm:grid-cols-2" : ""}`}>
        {choices.map((choice) => (
          <label key={choice.value} className={choiceClass(value === choice.value)}>
            <input
              type="radio"
              name={name}
              value={choice.value}
              checked={value === choice.value}
              onChange={() => onChange(choice.value)}
              className="mt-0.5 h-4 w-4 shrink-0 text-blue-600 focus:ring-0 focus:ring-offset-0"
            />
            <ChoiceText choice={choice} />
          </label>
        ))}
      </div>
      {hint && <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">{hint}</p>}
    </fieldset>
  );
}

/** Any of a few cards. */
export function CheckCards<T extends string>({
  legend, choices, columns = 2, values, onChange,
}: ChoiceProps<T> & { values: readonly T[]; onChange: (values: T[]) => void }) {
  return (
    <fieldset>
      <legend className={labelClass}>{legend}</legend>
      <div className={`grid gap-2 ${columns === 2 ? "grid-cols-2" : ""}`}>
        {choices.map((choice) => {
          const on = values.includes(choice.value);
          return (
            <label key={choice.value} className={choiceClass(on)}>
              <input
                type="checkbox"
                checked={on}
                onChange={() => onChange(on ? values.filter((v) => v !== choice.value) : [...values, choice.value])}
                className="mt-0.5 h-4 w-4 shrink-0 rounded text-blue-600 focus:ring-0 focus:ring-offset-0"
              />
              <ChoiceText choice={choice} />
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
