import { HttpError } from "./errors.js";

/** The company works on India time: "today" for entries and reports means today in Kerala. */
export const APP_TIME_ZONE = "Asia/Kolkata";

/** Today's date (YYYY-MM-DD) in the given time zone. */
export function todayIn(timeZone: string = APP_TIME_ZONE, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now); // en-CA formats as YYYY-MM-DD
}

/**
 * Entries record money that has already moved, so their date can't be later than today (India time).
 * Matches the form's date picker. A post-dated cheque is recorded on the day it clears.
 */
export function assertNotFuture(entryDate: string, now = new Date()) {
  const today = todayIn(APP_TIME_ZONE, now);
  if (entryDate > today) {
    throw new HttpError(400, "future_date", "The date can't be later than today", "entryDate");
  }
}
