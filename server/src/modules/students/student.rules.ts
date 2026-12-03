export const ADULT_AGE = 18;

/** Age in whole years on `today`, computed on UTC calendar dates. */
export function ageOn(dateOfBirth: Date, today = new Date()): number {
  let age = today.getUTCFullYear() - dateOfBirth.getUTCFullYear();
  const beforeBirthday =
    today.getUTCMonth() < dateOfBirth.getUTCMonth() ||
    (today.getUTCMonth() === dateOfBirth.getUTCMonth() && today.getUTCDate() < dateOfBirth.getUTCDate());
  if (beforeBirthday) age--;
  return age;
}

export function isMinor(dateOfBirth: Date, today = new Date()): boolean {
  return ageOn(dateOfBirth, today) < ADULT_AGE;
}

/** "YYYY-MM-DD" -> Date at UTC midnight (matches the @db.Date column). */
export function parseIsoDate(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}

export function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}
