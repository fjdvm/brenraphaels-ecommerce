/**
 * Keeps the Contact number field to what a PH mobile number can be while it is typed or pasted: digits only, at most 11
 * (09XXXXXXXXX), or a leading + that must start +63, followed by at most 10 more digits (+639XXXXXXXXX). Letters, spaces and
 * any other character never reach the field. The server still validates the whole number on Save.
 */
export const applicantPhoneLocalDigits = 11;
export const applicantPhoneInternationalLength = 13;

export function restrictApplicantPhoneInput(raw: string) {
  const value = raw.trim();
  if (value.startsWith("+")) {
    const digits = value.slice(1).replace(/\D/g, "");
    // Only +63 may follow the plus: "+", "+6" and "+63…" are kept as typed, anything else drops the plus.
    if ("63".startsWith(digits.slice(0, 2)) && (digits.length < 2 || digits.startsWith("63"))) {
      return `+${digits.slice(0, applicantPhoneInternationalLength - 1)}`;
    }
    return digits.slice(0, applicantPhoneLocalDigits);
  }
  return value.replace(/\D/g, "").slice(0, applicantPhoneLocalDigits);
}
