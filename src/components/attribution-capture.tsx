"use client";

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { captureAttribution } from '@/lib/attribution';
import { track } from '@/lib/track';

// One landing view / signup view per page load, however the visitor
// navigates around the SPA afterwards. Module-level on purpose.
let landingViewSent = false;
let signupViewSent = false;

/**
 * Zero-UI component mounted once in the root layout. Parses ad attribution
 * from the first URL of the page load and counts the anonymous page views
 * the funnel starts from.
 */
export function AttributionCapture() {
  const pathname = usePathname();
  const captured = useRef(false);

  useEffect(() => {
    // First-touch parse of whatever URL the visitor arrived on.
    if (!captured.current) {
      captured.current = true;
      captureAttribution();
    }

    if (pathname === '/' && !landingViewSent) {
      landingViewSent = true;
      const attribution = captureAttribution();
      track('landing_view', {
        ...(attribution?.source ? { source: attribution.source } : {}),
        ...(attribution?.campaign ? { campaign: attribution.campaign } : {}),
      });
    }

    if (pathname === '/signup' && !signupViewSent) {
      signupViewSent = true;
      track('signup_view');
    }
  }, [pathname]);

  return null;
}
