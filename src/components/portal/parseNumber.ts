/** "" is null (left empty); text that is not a number is NaN, so a range check refuses it. */
export function parseNumber(text: string, whole = false): number | null {
  if (text.trim() === "") return null;
  // Arabic keyboards type Arabic-Indic digits and an Arabic decimal comma.
  const latin = text
    .trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/٬/g, "")
    // "1,200" calories is twelve hundred, not 1.2; elsewhere a comma is a decimal one.
    .replace(whole ? /^\d{1,3}(,\d{3})+$/ : /$^/, (n) => n.replace(/,/g, ""))
    .replace(/[,٫]/g, ".");
  return latin === "." ? NaN : Number(latin);
}
