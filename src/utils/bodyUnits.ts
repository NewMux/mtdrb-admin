// Weights and heights as people read them. The database keeps kilograms and
// centimetres whatever the person chose (fitness_profiles.units is display only),
// so every value is converted on the way in and out, here and nowhere else.

export type Units = "metric" | "imperial";

const KG_PER_LB = 0.45359237;
const CM_PER_INCH = 2.54;

const round = (value: number, digits: number) => {
  const f = 10 ** digits;
  return Math.round(value * f) / f;
};

export const kgToLb = (kg: number): number => kg / KG_PER_LB;
export const lbToKg = (lb: number): number => lb * KG_PER_LB;

/** A weight in the person's unit, to one decimal (a weekly pace needs two: pass digits). */
export function weightInUnits(kg: number, units: Units, digits = 1): number {
  return round(units === "imperial" ? kgToLb(kg) : kg, digits);
}

/** What was typed, in kilograms with two decimals, as the database stores it. */
export function weightToKg(value: number, units: Units): number {
  return round(units === "imperial" ? lbToKg(value) : value, 2);
}

export function cmToFeet(cm: number): { feet: number; inches: number } {
  const total = Math.round(cm / CM_PER_INCH);
  return { feet: Math.floor(total / 12), inches: total % 12 };
}

export function feetToCm(feet: number, inches: number): number {
  return round((feet * 12 + inches) * CM_PER_INCH, 1);
}

export const lengthInUnits = (cm: number, units: Units): number => round(units === "imperial" ? cm / CM_PER_INCH : cm, 1);
export const lengthToCm = (value: number, units: Units): number => round(units === "imperial" ? value * CM_PER_INCH : value, 1);
