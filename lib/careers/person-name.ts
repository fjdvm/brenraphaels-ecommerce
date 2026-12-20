/** The profile stores one full name; the form asks for First, Middle and Last and joins them on save. */
export type NameParts = { first: string; middle: string; last: string };

const clean = (value: string) => value.replace(/\s+/g, " ").trim();

export const joinName = ({ first, middle, last }: NameParts) => [first, middle, last].map(clean).filter(Boolean).join(" ");

/** First word is the first name, last word the last name, anything between is the middle name. A two-word surname lands in Middle. */
export function splitName(fullName: string): NameParts {
  const words = clean(fullName).split(" ").filter(Boolean);
  if (words.length <= 1) return { first: words[0] ?? "", middle: "", last: "" };
  return { first: words[0], middle: words.slice(1, -1).join(" "), last: words[words.length - 1] };
}

/** Letters, spaces and . ' - only, the characters a person name can hold. */
export const nameCharactersOnly = (value: string) => value.replace(/[^\p{L}\p{M}\s'.-]/gu, "").replace(/\s{2,}/g, " ").slice(0, 70);
