'use server';

import { z } from 'zod';
import { adminDb, adminAuth } from '@/lib/firebase-admin';
import { resolveSignUpMethod } from '@/lib/sign-up-method';
import { recordFunnelStep } from '@/lib/funnel';
import type { Attribution } from '@/lib/types';

// Everything the client sends about where it came from is untrusted free text
// from a URL. Bound each field and drop anything that doesn't fit.
const short = z.string().trim().max(200).optional();
const AttributionSchema = z.object({
    source: short,
    medium: short,
    campaign: short,
    content: short,
    term: short,
    gclid: short,
    liFatId: short,
    referrer: short,
    landingPath: short,
    visitorId: z.string().uuid().optional(),
    consent: z.enum(['granted', 'denied', 'unknown']).default('unknown'),
    capturedAt: z.string().datetime().optional(),
});

function sanitizeAttribution(input: unknown): Attribution | null {
    const parsed = AttributionSchema.safeParse(input);
    if (!parsed.success) return null;
    const { capturedAt, ...rest } = parsed.data;
    // Strip undefined values so Firestore doesn't reject the write.
    const clean = Object.fromEntries(
        Object.entries(rest).filter(([, v]) => v !== undefined && v !== '')
    ) as Omit<Attribution, 'capturedAt'>;
    return { ...clean, capturedAt: capturedAt ?? new Date().toISOString() };
}

/**
 * Creates the Firestore profile document for a freshly signed-up user.
 *
 * Used by BOTH sign-up paths:
 *  - email/password (`/signup`) — the auth record has no displayName.
 *  - Google popup (`/login` and `/signup`) — `signInWithPopup` never creates a
 *    profile document by itself, so the Google button calls this too. Google
 *    accounts arrive with a displayName and a photoURL.
 *
 * Detection of "first-time user" is a plain existence check on the document
 * rather than `getAdditionalUserInfo(...)?.isNewUser`, so a sign-in that was
 * interrupted between the popup closing and the write landing self-heals the
 * next time the user signs in. It is safe to call on every sign-in.
 *
 * Every field that matters is read from the Admin SDK auth record, never from
 * a client-supplied value — in particular `signUpMethod`, which the Firestore
 * rules forbid clients from writing at all.
 *
 * `attribution` (which ad / campaign brought the visitor here) IS client
 * supplied — there is no other source for it — but it is validated, bounded,
 * only ever written once, and only affects conversion counters.
 *
 * Race note: AuthProvider also calls this (without attribution) the instant it
 * sees a signed-in user with no profile doc, and that call can land before the
 * signup form's own call. So when the document already exists but carries no
 * attribution and this call brings one, the attribution is merged in.
 */
export async function createUserProfile(firebaseToken: string, email: string, attribution?: unknown) {
    let uid: string;
    try {
        const decoded = await adminAuth.verifyIdToken(firebaseToken);
        uid = decoded.uid;
    } catch {
        throw new Error('Unauthorized');
    }

    const userDocRef = adminDb.collection('users').doc(uid);
    const existing = await userDocRef.get();
    const cleanAttribution = attribution === undefined ? null : sanitizeAttribution(attribution);

    if (existing.exists) {
        if (cleanAttribution && !existing.data()?.attribution) {
            await userDocRef.set({ attribution: cleanAttribution }, { merge: true });
        }
        return { success: true, created: false };
    }

    // Authoritative account data. The `email` argument is only a fallback for
    // the (impossible in practice) case of an auth record without an email.
    const authUser = await adminAuth.getUser(uid);
    const resolvedEmail = authUser.email ?? email;
    const displayName = authUser.displayName?.trim();

    await userDocRef.set({
        email: resolvedEmail,
        name: displayName || resolvedEmail.split('@')[0] || 'User',
        // Read off the auth record's linked providers, never from the client.
        signUpMethod: resolveSignUpMethod(authUser),
        photoURL: authUser.photoURL ?? null,
        ...(cleanAttribution ? { attribution: cleanAttribution } : {}),
    }, { merge: true });

    // Conversion funnel: account created. Idempotent, never fails signup.
    try {
        await recordFunnelStep(uid, 'signup_completed');
    } catch (funnelError) {
        console.error('Failed to record signup_completed:', funnelError);
    }

    return { success: true, created: true };
}
