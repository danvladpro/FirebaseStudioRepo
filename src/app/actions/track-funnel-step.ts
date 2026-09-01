'use server';

import { z } from 'zod';
import { adminAuth } from '@/lib/firebase-admin';
import { recordFunnelStep } from '@/lib/funnel';
import { CLIENT_FUNNEL_STEPS } from '@/lib/analytics';

const InputSchema = z.object({
  firebaseToken: z.string(),
  step: z.enum(CLIENT_FUNNEL_STEPS),
});

/**
 * Lets the client report the two funnel steps whose source of truth is a
 * client-side Firestore write (survey and primer completion). Every other
 * step is recorded directly by the server action or webhook that owns it.
 *
 * A user can only ever record a step for themselves, and `recordFunnelStep`
 * is idempotent, so the worst a misbehaving client can do is mark its own
 * survey/primer as done a little early.
 */
export async function trackFunnelStep(input: z.infer<typeof InputSchema>): Promise<void> {
  const parsed = InputSchema.safeParse(input);
  if (!parsed.success) return;

  let uid: string;
  try {
    uid = (await adminAuth.verifyIdToken(parsed.data.firebaseToken)).uid;
  } catch {
    return;
  }

  try {
    await recordFunnelStep(uid, parsed.data.step);
  } catch (err) {
    console.error(`trackFunnelStep: failed to record ${parsed.data.step}`, err);
  }
}
