/**
 * Shared, dependency-free definitions for the first-party analytics layer.
 *
 * Imported by BOTH the browser (`track.ts`, `attribution.ts`, the banner) and
 * the server (`/api/track`, `funnel.ts`), so nothing in here may touch
 * Firebase, `window`, or `server-only`.
 *
 * Design: docs/superpowers/specs/2026-09-01-consent-banner-and-conversion-tracking-design.md
 */

/** Anonymous, pre-signup events accepted by `POST /api/track`. */
export const ANONYMOUS_EVENTS = [
  'landing_view',
  'consent_choice',
  'cta_click',
  'signup_view',
  'exit_poll',
] as const;
export type AnonymousEvent = (typeof ANONYMOUS_EVENTS)[number];

/** Account-bound funnel steps recorded server-side on the user's profile. */
export const FUNNEL_STEPS = [
  'signup_completed',
  'survey_completed',
  'primer_completed',
  'free_challenge_completed',
  'free_drill_completed',
  'checkout_started',
  'purchase_completed',
] as const;
export type FunnelStep = (typeof FUNNEL_STEPS)[number];

/** The two funnel steps whose source of truth is a client-side write. */
export const CLIENT_FUNNEL_STEPS = ['survey_completed', 'primer_completed'] as const;
export type ClientFunnelStep = (typeof CLIENT_FUNNEL_STEPS)[number];

/** Free-tier item IDs whose first perfect run counts as a funnel step. */
export const FREE_CHALLENGE_ID = 'free-trial';
export const FREE_DRILL_ID = 'free-trial-drill';

/** Exit-poll answers accepted by `/api/track` (UI ships in phase 3). */
export const EXIT_POLL_REASONS = [
  'just-looking',
  'too-expensive',
  'not-for-me',
  'no-account',
  'other',
] as const;

/** Name of the strictly-necessary cookie that remembers the banner choice. */
export const CONSENT_COOKIE = 'nx-consent';
/** Consent-only storage keys (cleared when the visitor switches to "Only necessary"). */
export const VISITOR_ID_KEY = 'nx-vid';
export const ATTRIBUTION_KEY = 'nx-attrib';

/** Query-string parameters that carry ad attribution. */
export const ATTRIBUTION_PARAMS = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
  'gclid',
  'li_fat_id',
  'ref',
] as const;

/**
 * Firestore map keys are free-form, but we still normalise campaign / source
 * names so `Spring Launch` and `spring_launch` land in the same bucket and a
 * hostile query string can't create thousands of distinct keys.
 */
export function sanitizeKey(value: string | undefined | null, fallback = 'none'): string {
  if (!value) return fallback;
  const cleaned = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return cleaned || fallback;
}

/** `YYYY-MM-DD` in UTC — the document id of the daily metrics counter. */
export function dateKey(date: Date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export const ALL_TIME_KEY = 'all-time';
