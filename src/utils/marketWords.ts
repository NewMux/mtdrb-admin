import i18n from "../i18n";

// What gyms and coaches type about themselves, in one language: the languages they speak and
// what they teach. The usual words are shown to each reader in their own; anything else is
// shown as it was typed. MTDRB Go has the same list (lib/market-words.ts).

/** Text as it is looked up: no case, hyphens, hamzas or vowel marks. */
const fold = (text: string): string =>
  text.trim().toLowerCase().replace(/[\u064B-\u0652\u0640]/g, "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/[-_]/g, " ");

/** Every way each is usually written; the first is how it is shown. */
const WORDS: readonly (readonly [english: readonly string[], arabic: readonly string[]])[] = [
  [["English"], ["الإنجليزية", "إنجليزي", "إنجليزية", "اللغة الإنجليزية"]],
  [["Arabic"], ["العربية", "عربي", "عربية", "اللغة العربية"]],
  [["Hindi"], ["الهندية", "هندي"]],
  [["Urdu"], ["الأردية", "أردو", "الأوردو"]],
  [["Filipino", "Tagalog"], ["الفلبينية", "التاغالوغية", "فلبيني"]],
  [["Malayalam"], ["المالايالامية", "مليالم"]],
  [["Bengali", "Bangla"], ["البنغالية", "بنغالي"]],
  [["Tamil"], ["التاميلية"]],
  [["Persian", "Farsi"], ["الفارسية", "فارسي"]],
  [["Turkish"], ["التركية", "تركي"]],
  [["French"], ["الفرنسية", "فرنسي"]],
  [["Spanish"], ["الإسبانية", "إسباني"]],
  [["German"], ["الألمانية", "ألماني"]],
  [["Italian"], ["الإيطالية", "إيطالي"]],
  [["Portuguese"], ["البرتغالية", "برتغالي"]],
  [["Russian"], ["الروسية", "روسي"]],
  [["Chinese", "Mandarin"], ["الصينية", "صيني"]],
  [["Strength", "Strength training"], ["القوة", "قوة", "تمارين القوة", "تدريب القوة"]],
  [["Weight loss", "Fat loss", "Losing weight"], ["إنقاص الوزن", "خسارة الوزن", "تخسيس", "التخسيس", "حرق الدهون"]],
  [["Muscle gain", "Muscle building", "Building muscle", "Hypertrophy"], ["بناء العضلات", "زيادة العضلات", "تضخيم"]],
  [["Bodybuilding"], ["كمال الأجسام"]],
  [["Powerlifting"], ["رفع القوة"]],
  [["Olympic lifting", "Weightlifting"], ["رفع الأثقال"]],
  [["HIIT"], ["هيت", "تمارين عالية الشدة"]],
  [["CrossFit"], ["كروس فت", "كروسفت", "كروس فيت"]],
  [["Functional training", "Functional fitness", "Functional"], ["التدريب الوظيفي", "لياقة وظيفية", "تدريب وظيفي"]],
  [["Conditioning"], ["اللياقة العامة", "رفع اللياقة"]],
  [["Cardio"], ["كارديو", "تمارين القلب"]],
  [["Endurance"], ["التحمل", "تحمل"]],
  [["Calisthenics", "Bodyweight"], ["كاليسثينكس", "تمارين وزن الجسم"]],
  [["Mobility", "Flexibility"], ["المرونة", "مرونة"]],
  [["Stretching"], ["الإطالة", "إطالة"]],
  [["Yoga"], ["يوغا", "يوجا", "اليوغا"]],
  [["Pilates"], ["بيلاتس", "البيلاتس"]],
  [["Boxing"], ["الملاكمة", "ملاكمة"]],
  [["Kickboxing"], ["الكيك بوكسينغ", "كيك بوكسينغ", "كيك بوكس"]],
  [["Martial arts", "MMA"], ["الفنون القتالية", "فنون قتالية"]],
  [["Running"], ["الجري", "جري", "الركض"]],
  [["Cycling"], ["ركوب الدراجات", "الدراجات"]],
  [["Spinning", "Indoor cycling"], ["سبينينغ", "دراجات داخلية"]],
  [["Swimming"], ["السباحة", "سباحة"]],
  [["Dance"], ["الرقص"]],
  [["Zumba"], ["زومبا"]],
  [["Padel"], ["بادل", "البادل"]],
  [["Tennis"], ["التنس", "تنس"]],
  [["Football"], ["كرة القدم"]],
  [["Nutrition"], ["التغذية", "تغذية"]],
  [["Rehabilitation", "Rehab"], ["إعادة التأهيل", "التأهيل", "تأهيل"]],
  [["Injury recovery", "Injury rehab"], ["التعافي من الإصابات"]],
  [["Women", "Ladies"], ["السيدات", "سيدات", "النساء"]],
  [["Women's fitness", "Ladies' fitness"], ["لياقة السيدات", "لياقة نسائية"]],
  [["Prenatal", "Pregnancy"], ["الحمل", "تمارين الحوامل"]],
  [["Postnatal"], ["بعد الولادة"]],
  [["Kids", "Children"], ["الأطفال", "أطفال"]],
  [["Seniors", "Older adults"], ["كبار السن"]],
  [["Beginners"], ["المبتدئون", "المبتدئين", "مبتدئين"]],
  [["Personal training"], ["تدريب شخصي", "التدريب الشخصي"]],
  [["Group classes", "Classes"], ["حصص جماعية", "الحصص الجماعية"]],
  [["Online coaching", "Online"], ["تدريب عن بعد", "أونلاين"]],
];

const shown = { en: new Map<string, string>(), ar: new Map<string, string>() };
for (const [english, arabic] of WORDS) {
  for (const word of arabic) shown.en.set(fold(word), english[0]!);
  for (const word of english) shown.ar.set(fold(word), arabic[0]!);
}

/** One of them in the reader's language, or as it was typed. */
export const marketWord = (typed: string): string => shown[i18n.language === "ar" ? "ar" : "en"].get(fold(typed)) ?? typed.trim();

export const marketWords = (typed: readonly string[]): string[] => typed.map(marketWord);
