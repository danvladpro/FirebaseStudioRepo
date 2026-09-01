import 'server-only';
import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from '@/lib/firebase-admin';
import type { Attribution, FunnelTimestamps, UserProfile } from '@/lib/types';
import { ALL_TIME_KEY, dateKey, sanitizeKey, type FunnelStep } from '@/lib/analytics';

/**
 * Records an account-bound conversion step exactly once per user.
 *
 * Writes the timestamp onto `users/{uid}.funnel` and bumps the matching
 * counters on `metrics/{today}` and `metrics/all-time` in a single
 * transaction. Idempotent: a second call for the same user + step is a no-op,
 * so Stripe webhook retries, double-submits and re-runs of the free drill
 * never double count.
 *
 * Every caller wraps this in try/catch — analytics must never break the
 * user-facing operation it is attached to.
 */

interface StepConfig {
  timestampField: keyof FunnelTimestamps;
  counter: string;
  /** Also break this counter down by the campaign that acquired the user. */
  byCampaign?: boolean;
}

const STEP_CONFIG: Record<FunnelStep, StepConfig> = {
  signup_completed: { timestampField: 'signedUpAt', counter: 'signups', byCampaign: true },
  survey_completed: { timestampField: 'surveyCompletedAt', counter: 'surveyCompleted' },
  primer_completed: { timestampField: 'primerCompletedAt', counter: 'primerCompleted' },
  free_challenge_completed: { timestampField: 'freeChallengeCompletedAt', counter: 'freeChallengeCompleted' },
  free_drill_completed: { timestampField: 'freeDrillCompletedAt', counter: 'freeDrillCompleted' },
  checkout_started: { timestampField: 'checkoutStartedAt', counter: 'checkoutStarted' },
  purchase_completed: { timestampField: 'paidAt', counter: 'purchases', byCampaign: true },
};

export interface PurchaseDetails {
  plan?: string;
  amountCents?: number | null;
}

function campaignKey(attribution: Attribution | undefined): string {
  // Prefer the campaign; fall back to the source so gclid-only / referrer-only
  // visitors are still grouped rather than lumped into "none".
  return sanitizeKey(attribution?.campaign ?? attribution?.source);
}

/** @returns `true` if the step was recorded now, `false` if it had already been recorded. */
export async function recordFunnelStep(
  uid: string,
  step: FunnelStep,
  details: PurchaseDetails = {}
): Promise<boolean> {
  const config = STEP_CONFIG[step];
  const userRef = adminDb.collection('users').doc(uid);
  const metrics = adminDb.collection('metrics');
  const now = new Date();

  return adminDb.runTransaction(async (tx) => {
    const snap = await tx.get(userRef);
    if (!snap.exists) return false;

    const profile = snap.data() as UserProfile;
    if (profile.funnel?.[config.timestampField]) return false;

    const profileUpdate: Record<string, string> = {
      [`funnel.${config.timestampField}`]: now.toISOString(),
    };
    if (step === 'purchase_completed' && details.plan) {
      profileUpdate['funnel.paidPlan'] = details.plan;
    }
    tx.update(userRef, profileUpdate);

    const increments: Record<string, unknown> = { [config.counter]: FieldValue.increment(1) };
    if (config.byCampaign) {
      increments[`${config.counter}ByCampaign`] = { [campaignKey(profile.attribution)]: FieldValue.increment(1) };
      increments[`${config.counter}BySource`] = { [sanitizeKey(profile.attribution?.source, 'direct')]: FieldValue.increment(1) };
    }
    if (step === 'purchase_completed') {
      if (details.plan) {
        increments.purchasesByPlan = { [sanitizeKey(details.plan)]: FieldValue.increment(1) };
      }
      if (typeof details.amountCents === 'number' && details.amountCents > 0) {
        increments.revenueCents = FieldValue.increment(details.amountCents);
      }
    }

    tx.set(metrics.doc(dateKey(now)), increments, { merge: true });
    tx.set(metrics.doc(ALL_TIME_KEY), increments, { merge: true });
    return true;
  });
}
