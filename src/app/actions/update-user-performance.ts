
'use server';

import { adminDb, adminAuth } from '@/lib/firebase-admin';
import { PerformanceRecord } from '@/lib/types';
import { z } from 'zod';
import { CHALLENGE_SETS } from '@/lib/challenges';
import { DRILL_SET } from '@/lib/drills';
import { recordFunnelStep } from '@/lib/funnel';
import { FREE_CHALLENGE_ID, FREE_DRILL_ID } from '@/lib/analytics';

const UpdateUserPerformanceSchema = z.object({
    firebaseToken: z.string(),
    setId: z.string(),
    time: z.number(),
    score: z.number(),
});

const generateCertificateId = () => {
    return `cert-${crypto.randomUUID()}`;
};

export async function updateUserPerformance(input: z.infer<typeof UpdateUserPerformanceSchema>) {
    const validation = UpdateUserPerformanceSchema.safeParse(input);

    if (!validation.success) {
        throw new Error(validation.error.errors.map(e => e.message).join(', '));
    }

    const { firebaseToken, setId, time, score } = validation.data;

    let uid: string;
    try {
        const decoded = await adminAuth.verifyIdToken(firebaseToken);
        uid = decoded.uid;
    } catch {
        throw new Error("Authentication failed. Please log in again.");
    }

    const userDocRef = adminDb.collection('users').doc(uid);

    try {
        let isNewBest = false;

        await adminDb.runTransaction(async (transaction) => {
            const userDoc = await transaction.get(userDocRef);

            if (!userDoc.exists) {
                throw new Error("User document does not exist.");
            }

            const userData = userDoc.data();
            const currentPerformance = userData?.performance?.[setId] as PerformanceRecord | undefined;

            const newBestScore = Math.max(currentPerformance?.bestScore ?? 0, score);

            let newBestTime = currentPerformance?.bestTime ?? null;
            if (score === 100) {
                if (newBestTime === null || time < newBestTime) {
                    newBestTime = time;
                    isNewBest = true;
                }
            }

            const newPerformanceRecord: PerformanceRecord = {
                bestTime: newBestTime,
                bestScore: newBestScore,
                lastTrained: new Date().toISOString(),
            };

            transaction.update(userDocRef, {
                [`performance.${setId}`]: newPerformanceRecord
            });

            const updatedPerformance = { ...userData?.performance, [setId]: newPerformanceRecord };

            const allChallengeIds = CHALLENGE_SETS.map(c => c.id);
            const allDrillIds = DRILL_SET.drills.map(d => d.id);
            const allRequiredIds = [...allChallengeIds, ...allDrillIds];

            const allItemsPassed = allRequiredIds.every(id => {
                return updatedPerformance[id]?.bestScore === 100;
            });

            if (allItemsPassed && !userData?.masteryCertificateId) {
                const certificateId = generateCertificateId();
                transaction.update(userDocRef, {
                    masteryCertificateId: certificateId,
                    masteryCertificateDate: new Date().toISOString(),
                });
            }
        });

        // Conversion funnel: first perfect run of the free challenge / drill.
        // Idempotent, and never allowed to fail the save above.
        if (score === 100 && (setId === FREE_CHALLENGE_ID || setId === FREE_DRILL_ID)) {
            try {
                await recordFunnelStep(
                    uid,
                    setId === FREE_CHALLENGE_ID ? 'free_challenge_completed' : 'free_drill_completed'
                );
            } catch (funnelError) {
                console.error("Failed to record funnel step:", funnelError);
            }
        }

        return { success: true, newBest: isNewBest };

    } catch (error) {
        console.error("Error updating user performance:", error);
        throw new Error("Could not save your results. Please try again.");
    }
}
