/** The profile form's repeating rows exactly as typed: strings only, so a half-filled row can be read back and kept. */
export type EducationRow = { school: string; qualification: string; fieldOfStudy: string; startedOn: string; completedOn: string };
export type WorkRow = { employer: string; title: string; startedOn: string; endedOn: string; description: string };
export type Suggested = { suggested?: boolean };
export type FormRows = { education: Array<EducationRow & Suggested>; workHistory: Array<WorkRow & Suggested>; skills: string[]; suggestedSkills: string[] };

const all = (form: FormData, key: string) => form.getAll(key).map((value) => String(value));

/** The Education and Work history rows of the profile form, in order, one object per row (a row is one value from each column). */
export function rowsFromForm(form: FormData) {
  const column = (key: string, index: number) => all(form, key)[index] ?? "";
  return {
    education: all(form, "school").map((school, index): EducationRow => ({
      school, qualification: column("qualification", index), fieldOfStudy: column("fieldOfStudy", index),
      startedOn: column("educationStartedOn", index), completedOn: column("completedOn", index),
    })),
    workHistory: all(form, "employer").map((employer, index): WorkRow => ({
      employer, title: column("title", index), startedOn: column("workStartedOn", index),
      endedOn: column("endedOn", index), description: column("description", index),
    })),
  };
}
