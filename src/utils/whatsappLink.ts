/** Dialling codes of the countries a business can be in. */
const DIAL: Record<string, string> = { AE: "971", BH: "973", KW: "965", OM: "968", QA: "974", SA: "966" };

/**
 * A phone number as WhatsApp wants it: digits only, with the country code. One written the
 * local way ("3300 0000", "050 123 4567") gets the business's own; one with "+" or "00" in
 * front is already whole. `place` is the business's country or, when it has not chosen one,
 * its currency, which begins with the same two letters (BH, BHD). MTDRB Go has the same rule
 * (lib/whatsapp.ts), and so has the database for a page's own number (page_phone()).
 */
export function whatsAppDigits(phone: string | null | undefined, place?: string | null): string {
  const raw = (phone ?? "").trim();
  const digits = raw.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/\D/g, "");
  if (digits.startsWith("00")) return digits.slice(2);
  if (raw.startsWith("+")) return digits;
  const local = digits.replace(/^0/, "");
  const code = DIAL[(place ?? "").trim().toUpperCase().slice(0, 2)];
  // The Gulf's mobile numbers have eight digits, nine in the UAE and Saudi Arabia.
  return code && (local.length === 8 || local.length === 9) ? code + local : digits;
}

/** WhatsApp's link to a chat with this number, with the message typed in. Null when there is no number to use. */
export function whatsAppLink(phone: string | null | undefined, message: string, place?: string | null): string | null {
  const digits = whatsAppDigits(phone, place);
  return digits.length >= 8 ? `https://wa.me/${digits}?text=${encodeURIComponent(message)}` : null;
}
