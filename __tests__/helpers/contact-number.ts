let next = 0;

/** A different valid PH mobile number on every call, since each Customer's contact number is unique. */
export function uniqueContactNumber(): string {
  next += 1;
  return `0917${String(next).padStart(7, "0")}`;
}
