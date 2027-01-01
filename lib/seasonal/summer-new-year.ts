/**
 * Summer New Year look for the home page (31 Dec 2026 to 7 Jan 2027, Sydney time).
 *
 * New Year falls in high summer in Australia, so for one week the hero's silk takes
 * the warm colours of a summer evening by the sea (turquoise shallows, cobalt
 * water, sunset pink and a mango sun), the logo on the rate board wears a Santa hat and
 * Santa's sleigh rides along the board's bottom line,
 * the Sydney and Tehran clocks count down to midnight, and a few fireworks of light
 * open over the silk.
 *
 * Everything switches on and off by itself from these dates; nothing needs a deploy.
 * Delete this file and its uses once the week is over.
 */

export const NEW_YEAR = 2027;

/** First moment of the summer look: 31 Dec 2026, 00:00 Sydney (AEDT). */
export const SUMMER_NEW_YEAR_STARTS = Date.parse("2026-12-31T00:00:00+11:00");
/** First moment after it: 8 Jan 2027, 00:00 Sydney (AEDT). */
export const SUMMER_NEW_YEAR_ENDS = Date.parse("2027-01-08T00:00:00+11:00");

/** Midnight, 1 Jan 2027, in the two cities the clocks show. Tehran is UTC+3:30 all year. */
export const NEW_YEAR_MIDNIGHT = {
  syd: Date.parse("2027-01-01T00:00:00+11:00"),
  thr: Date.parse("2027-01-01T00:00:00+03:30"),
} as const;

export function isSummerNewYear(now: number = Date.now()): boolean {
  return now >= SUMMER_NEW_YEAR_STARTS && now < SUMMER_NEW_YEAR_ENDS;
}

/**
 * For the home page's server render (rebuilt every few minutes): the moment it is
 * drawn, which the dated parts in the browser hydrate against, and whether the
 * summer look is on then.
 */
export function homeRenderMoment(): { renderedAt: number; summer: boolean } {
  const renderedAt = Date.now();
  return { renderedAt, summer: isSummerNewYear(renderedAt) };
}

/**
 * The silk's summer colours, cool to warm, like a summer evening by the sea:
 * turquoise shallows, cobalt water (the logo's blue), sunset pink and the mango
 * of a low sun. (Cobalt straight into coral went a muddy mauve in the middle;
 * pink keeps the blend clean and still passes through coral on its way to gold.)
 */
export const SILK_SUMMER = ["#14d1c0", "#1e49e2", "#f2508a", "#ffb547"];
