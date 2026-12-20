let fixed: Date | null = null;

/** The one source of "now" for business rules (dates, deadlines); tests pin it with `setNow`, nothing outside the process can. Bookkeeping stamps stay on the database `now()`. */
export const now = () => fixed ?? new Date();
export const setNow = (d: Date | null) => { fixed = d; };
/** Today's date in Europe/Zurich, YYYY-MM-DD. */
export const zurichToday = () => now().toLocaleDateString("en-CA", { timeZone: "Europe/Zurich" });
