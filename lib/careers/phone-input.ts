/**
 * Keeps the Contact number field to what a PH mobile number can be while it is typed or pasted: digits only, at most 11
 * (09XXXXXXXXX), or a leading + that must start +63, followed by at most 10 more digits (+639XXXXXXXXX). Letters, spaces and
 * any other character never reach the field. The server still validates the whole number on Save.
 */
export const applicantPhoneLocalDigits = 11;
export const applicantPhoneInternationalLength = 13;

/** The longest start of `digits` that can still become a PH mobile number written with this prefix, e.g. "09" or "639". */
const fitsPrefix = (digits: string, prefix: string) => {
  let kept = 0;
  while (kept < digits.length && kept < prefix.length && digits[kept] === prefix[kept]) kept += 1;
  return kept < Math.min(digits.length, prefix.length) ? digits.slice(0, kept) : digits;
};

export function restrictApplicantPhoneInput(raw: string) {
  const value = raw.trim();
  const digits = value.replace(/\D/g, "");
  // +639XXXXXXXXX: after the plus only 63, then 9, may follow.
  if (value.startsWith("+") && (digits.length === 0 || digits[0] === "6")) {
    return `+${fitsPrefix(digits, "639").slice(0, applicantPhoneInternationalLength - 1)}`;
  }
  // 09XXXXXXXXX: a leading 0, then 9. Anything that cannot become a PH mobile number never reaches the field.
  return fitsPrefix(digits, "09").slice(0, applicantPhoneLocalDigits);
}
