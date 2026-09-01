import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { FieldValue } from 'firebase-admin/firestore';
import { adminDb } from '@/lib/firebase-admin';
import {
  ALL_TIME_KEY,
  ANONYMOUS_EVENTS,
  EXIT_POLL_REASONS,
  dateKey,
  sanitizeKey,
} from '@/lib/analytics';

/**
 * Anonymous, pre-signup event sink.
 *
 * Public endpoint (no auth — the visitor has no account yet), so it accepts
 * only an allow-list of event names with tightly bounded props, and the only
 * thing it can do is increment counters on the server-only `metrics`
 * collection. Nothing per-visitor is stored unless the visitor granted
 * analytics consent and sent a visitor id — and even then only as a count.
 */

const MAX_BODY_BYTES = 2_048;

const BodySchema = z.object({
  name: z.enum(ANONYMOUS_EVENTS),
  props: z.record(z.string().max(40), z.string().max(200)).refine(
    (p) => Object.keys(p).length <= 8,
    'too many props'
  ).default({}),
  visitorId: z.string().uuid().optional(),
});

type Increments = Record<string, unknown>;

function inc(n = 1) {
  return FieldValue.increment(n);
}

/** Map an event to the counter fields it bumps. Unknown props are ignored. */
function incrementsFor(name: z.infer<typeof BodySchema>['name'], props: Record<string, string>, hasVisitorId: boolean): Increments | null {
  switch (name) {
    case 'landing_view':
      return {
        landingViews: inc(),
        ...(hasVisitorId ? { landingViewsWithConsent: inc() } : {}),
        landingViewsBySource: { [sanitizeKey(props.source, 'direct')]: inc() },
        landingViewsByCampaign: { [sanitizeKey(props.campaign)]: inc() },
      };

    case 'consent_choice':
      if (props.choice === 'granted') return { consentGranted: inc() };
      if (props.choice === 'denied') return { consentDenied: inc() };
      return null;

    case 'cta_click':
      return {
        ctaClicks: inc(),
        ctaClicksByLocation: { [sanitizeKey(props.location, 'unknown')]: inc() },
      };

    case 'signup_view':
      return { signupViews: inc() };

    case 'exit_poll': {
      const reason = props.reason;
      if (!(EXIT_POLL_REASONS as readonly string[]).includes(reason)) return null;
      return { exitPoll: { [reason]: inc() } };
    }
  }
}

export async function POST(req: NextRequest) {
  const lengthHeader = Number(req.headers.get('content-length') ?? 0);
  if (lengthHeader > MAX_BODY_BYTES) {
    return NextResponse.json({ error: 'Payload too large' }, { status: 413 });
  }

  let parsed: z.infer<typeof BodySchema>;
  try {
    const text = await req.text();
    if (text.length > MAX_BODY_BYTES) {
      return NextResponse.json({ error: 'Payload too large' }, { status: 413 });
    }
    const result = BodySchema.safeParse(JSON.parse(text));
    if (!result.success) {
      return NextResponse.json({ error: 'Invalid event' }, { status: 400 });
    }
    parsed = result.data;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const increments = incrementsFor(parsed.name, parsed.props, !!parsed.visitorId);
  if (!increments) {
    return NextResponse.json({ error: 'Invalid event' }, { status: 400 });
  }

  try {
    const metrics = adminDb.collection('metrics');
    const batch = adminDb.batch();
    batch.set(metrics.doc(dateKey()), increments, { merge: true });
    batch.set(metrics.doc(ALL_TIME_KEY), increments, { merge: true });
    await batch.commit();
  } catch (err) {
    // Never surface analytics failures to the visitor; just log for ops.
    console.error('track: failed to write metrics', err);
  }

  return new NextResponse(null, { status: 204 });
}
