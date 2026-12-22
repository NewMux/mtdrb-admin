// The words the database puts into a reminder (automation_days_text and
// automation_date_text in supabase/migrations/20270112090000_automations_and_follow_ups.sql),
// for the preview in Settings and the demo. Arabic with ordinary digits, as there.

type Language = "en" | "ar";

const MONTHS: Record<Language, string[]> = {
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  ar: ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"],
};

export function daysPhrase(days: number, language: Language): string {
  if (language === "en") return days === 1 ? "1 day" : `${days} days`;
  if (days === 1) return "يوم واحد";
  if (days === 2) return "يومين";
  const rest = days % 100;
  if (rest >= 3 && rest <= 10) return `${days} أيام`;
  return rest >= 11 ? `${days} يومًا` : `${days} يوم`;
}

export const longDay = (day: Date, language: Language): string => `${day.getDate()} ${MONTHS[language][day.getMonth()]} ${day.getFullYear()}`;
