/**
 * WhatsApp's link to a chat with this number, with the message typed in. Null when there
 * is no number. wa.me takes the digits with the country code and no "00" in front.
 */
export function whatsAppLink(phone: string | null | undefined, message: string): string | null {
  const digits = (phone ?? "").replace(/\D/g, "").replace(/^00/, "");
  return digits ? `https://wa.me/${digits}?text=${encodeURIComponent(message)}` : null;
}
