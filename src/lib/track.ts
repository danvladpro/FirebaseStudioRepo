"use client";

import type { AnonymousEvent } from './analytics';
import { getVisitorId } from './attribution';

/**
 * Fire-and-forget anonymous event to `POST /api/track`.
 *
 * Nothing is stored on the device by this call. The visitor id is attached
 * only when the visitor accepted analytics (see `getVisitorId`). Never throws
 * and never blocks the UI — analytics must not be able to break the app.
 */
export function track(name: AnonymousEvent, props: Record<string, string> = {}): void {
  if (typeof window === 'undefined') return;
  if (process.env.NEXT_PUBLIC_DISABLE_ANALYTICS === '1') return;

  const body = JSON.stringify({ name, props, visitorId: getVisitorId() });

  try {
    void fetch('/api/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => {
      /* swallow — analytics is best effort */
    });
  } catch {
    // fetch itself can throw synchronously in exotic environments; ignore.
  }
}
