/**
 * Which language the Customer writes in, so our fixed sentences match the model's replies. Filipino and Taglish both get
 * the Taglish sentences: they read naturally to either. Everything here is fixed in code.
 */
export type ChatLanguage = "english" | "taglish";

/** Short Tagalog words that rarely appear in English sentences. "na" and "pa" are left out: "na" is too common in names. */
const markers = new Set([
  "po", "opo", "ba", "ang", "ng", "nang", "mga", "ko", "ako", "akin", "ka", "mo", "ikaw", "kayo", "kami", "tayo", "namin", "natin", "niyo", "nyo",
  "naman", "yung", "iyong", "yun", "iyon", "ito", "dito", "diyan", "dyan", "paano", "pano", "saan", "san", "kailan", "kelan", "asan", "nasaan",
  "bakit", "ano", "anong", "sino", "magkano", "ilan", "wala", "walang", "meron", "mayroon", "may", "hindi", "di", "huwag", "wag", "lang", "lamang",
  "talaga", "sana", "pwede", "puwede", "pede", "gusto", "kasi", "pero", "kung", "sa", "si", "ni", "kay", "salamat", "maraming", "kailangan",
  "dumating", "darating", "padala", "pinadala", "bayad", "magbayad", "nabayaran", "order", "inorder", "na-order",
]);
/** "order" is in the list for "yung order ko"; on its own it is English, so it never counts alone. */
const neutral = new Set(["order", "may"]);

function markerCount(text: string): { tagalog: number; words: number } {
  const words = text.toLowerCase().match(/[a-zñ-]+/g) ?? [];
  const hits = words.filter((word) => markers.has(word));
  const tagalog = hits.filter((word) => !neutral.has(word)).length;
  return { tagalog: tagalog > 0 ? hits.length : 0, words: words.length };
}

/** Taglish when two Tagalog words appear, or one in a short message; else the last Customer turn's language; else English. */
export function languageOf(message: string, earlierCustomerTurns: readonly string[] = []): ChatLanguage {
  const { tagalog, words } = markerCount(message);
  if (tagalog >= 2 || (tagalog === 1 && words <= 4)) return "taglish";
  // A short message with no Tagalog words ("ok", "#12", "thanks") keeps the language of the chat so far.
  const previous = earlierCustomerTurns.at(-1);
  if (words <= 3 && previous !== undefined) return languageOf(previous);
  return "english";
}

export type Bilingual = { english: string; taglish: string };

export const say = (texts: Bilingual, language: ChatLanguage): string => texts[language];
