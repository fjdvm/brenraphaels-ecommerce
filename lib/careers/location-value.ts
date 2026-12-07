/** An Applicant's Location is stored as one "City, Province" text (a city name may hold a comma, the province never does). */
export const joinLocation = (city: string, province: string) => `${city}, ${province}`;

/** The Province and City a stored Location names, or null when it is not in the lists (a value from before the dropdowns, say). */
export function splitLocation(value: string, choices: Record<string, string[]>): { province: string; city: string } | null {
  const at = value.lastIndexOf(", ");
  if (at < 0) return null;
  const city = value.slice(0, at);
  const province = value.slice(at + 2);
  return choices[province]?.includes(city) ? { province, city } : null;
}
