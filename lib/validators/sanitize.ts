const whitespace = /\s+/g;
// Control characters plus invisible formatting ones (zero-width spaces, bidi overrides).
const invisibleCharacters = /[^\P{Cc}\n]|\p{Cf}/gu;
const invisibleCharacter = /[^\P{Cc}\n]|\p{Cf}/u;
const phoneSeparators = /[\s().-]/g;

/** Normalises free text: one Unicode form, single spaces, no invisible characters. */
export function cleanText(value: string) {
  return value
    .normalize("NFC")
    .replace(whitespace, " ")
    .replace(invisibleCharacters, "")
    .trim();
}

/** Whether input contains a control or invisible formatting character we reject rather than strip. */
export function hasInvisibleCharacters(value: string) {
  return invisibleCharacter.test(value);
}

const zeroWidthJoiner = "\u200d";
/** What can come right before a joiner inside one emoji: the emoji itself, a skin tone, or the emoji-style selector. */
const emojiBeforeJoiner = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\ufe0f]/u;
const emojiAfterJoiner = /\p{Extended_Pictographic}/u;

/** A zero-width joiner that glues two emoji into one (the family emoji) is part of the emoji, not hidden text. */
function isEmojiJoiner(characters: readonly string[], index: number) {
  return characters[index] === zeroWidthJoiner
    && emojiBeforeJoiner.test(characters[index - 1] ?? "")
    && emojiAfterJoiner.test(characters[index + 1] ?? "");
}

/**
 * Like `hasInvisibleCharacters`, for a one-line message: a joiner inside an emoji sequence is allowed, and so are tabs and
 * line breaks, which are plain spacing that `cleanChatText` turns into single spaces.
 */
export function hasInvisibleCharactersOutsideEmoji(value: string) {
  const characters = Array.from(value);
  return characters.some((character, index) =>
    invisibleCharacter.test(character) && !/\s/.test(character) && !isEmojiJoiner(characters, index));
}

/** Normalises a one-line chat message like `cleanText`, keeping the joiners that hold emoji sequences together. */
export function cleanChatText(value: string) {
  const characters = Array.from(value.normalize("NFC").replace(whitespace, " "));
  return characters
    .filter((character, index) => !invisibleCharacter.test(character) || isEmojiJoiner(characters, index))
    .join("")
    .replace(whitespace, " ")
    .trim();
}

/** Normalises free text while keeping intentional line breaks. */
export function cleanMultilineText(value: string) {
  return value
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .trim();
}

/** Normalises a person's name without changing punctuation that is part of it. */
export function cleanName(value: string) {
  return cleanText(value).replace(/(^|[\s'.-])(\p{L})/gu, (_, prefix: string, letter: string) =>
    `${prefix}${letter.toLocaleUpperCase()}`,
  ).replace(/(\p{L})(\p{L}*)/gu, (_, first: string, rest: string) =>
    `${first}${rest.toLocaleLowerCase()}`,
  );
}

export function cleanEmail(value: string) {
  return cleanText(value).toLowerCase();
}

/** Drops the spaces, dashes and brackets people type inside a phone number. */
export function cleanPhone(value: string) {
  return cleanText(value).replace(phoneSeparators, "");
}

const unsafeFileNameCharacters = /[^a-zA-Z0-9._-]/g;

/** Reduces an uploaded file's name to characters safe for a storage pathname. */
export function cleanFileName(value: string) {
  return cleanText(value).replace(unsafeFileNameCharacters, "-");
}

/** Normalises a comma-separated list: trimmed items, no blanks, no case-insensitive duplicates. */
export function cleanList(value: string) {
  const seen = new Set<string>();
  return cleanText(value)
    .split(",")
    .map((item) => item.trim())
    .filter((item) => {
      const key = item.toLocaleLowerCase();
      if (!item || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .join(", ");
}

const modelSpaces = /[\t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g;
const modelZeroWidth = /[\u00ad\u200b-\u200d\u2060\ufeff]/g;

/**
 * Models write "10:19 AM" with a narrow no-break space and sometimes a zero-width one; the Ticket message check rejects
 * invisible characters, so a summary that read fine could not be sent. Turn the spaces into plain spaces and drop the zero-width ones.
 */
export function cleanModelText(text: string) {
  return text.replace(modelSpaces, " ").replace(modelZeroWidth, "");
}

/**
 * Everything a model writes before anyone reads it: `cleanModelText`, then no control or bidi characters, one Unicode form
 * and tidy line breaks. Length is the fact check's job: it refuses an over-long answer rather than cutting it.
 */
export function cleanModelOutput(text: string) {
  return cleanMultilineText(cleanModelText(text).replace(/\r\n?/g, "\n").replace(invisibleCharacters, ""))
    .replace(/\n{3,}/g, "\n\n");
}
