import { FIELDS_OF_STUDY } from "./profile-options";

/** "Other" lets an Applicant type a field that is not on the list, within these limits. */
export const OTHER_FIELD_MAX_WORDS = 8;
export const OTHER_FIELD_MAX_LENGTH = 80;
export const NOT_APPLICABLE = "N/A";
export const OTHER_OPTION = "Other";

const words = (value: string) => value.trim().split(/\s+/).filter(Boolean);

/** Elementary has no field of study, so the field is not asked for and is saved as N/A. */
export const isElementary = (qualification: string) => /^elementary\b/i.test(qualification.trim());

export const fieldOfStudyChoices = [...FIELDS_OF_STUDY, OTHER_OPTION];

/** Which dropdown choice a saved value shows as: a listed field, N/A, or Other (with the value typed in). */
export function choiceFor(value: string) {
  if (!value || value === NOT_APPLICABLE) return "";
  return FIELDS_OF_STUDY.includes(value) ? value : OTHER_OPTION;
}

/** A message when a typed field of study is too long, otherwise null. */
export function otherFieldProblem(value: string) {
  if (words(value).length > OTHER_FIELD_MAX_WORDS) return `Use ${OTHER_FIELD_MAX_WORDS} words or fewer.`;
  if (value.length > OTHER_FIELD_MAX_LENGTH) return `Use ${OTHER_FIELD_MAX_LENGTH} characters or fewer.`;
  return null;
}
