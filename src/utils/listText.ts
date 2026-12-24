import i18n from "../i18n";

/** Words one after the other, with the comma of the screen's language. */
export const listed = (parts: readonly string[]): string => parts.join(i18n.language === "ar" ? "، " : ", ");

/** A list somebody typed, taken apart at a comma of either language or a new line. */
export const splitTyped = (text: string): string[] =>
  text.split(/[,،\n]/).map((part) => part.trim()).filter(Boolean);
