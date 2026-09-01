"use client";

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import { withAttribution } from '@/lib/attribution';
import { track } from '@/lib/track';

/**
 * A `/signup` link that (a) forwards the ad attribution query string so a
 * full reload on the signup page still knows which campaign sent the visitor,
 * and (b) counts the click. Renders the plain href on the server and during
 * hydration, then upgrades one frame after mount — the landing page stays
 * fully static.
 */
export function SignupLink({
  className,
  location,
  children,
}: {
  className?: string;
  /** Where on the page this CTA lives — becomes a counter key. */
  location: string;
  children: ReactNode;
}) {
  const [href, setHref] = useState('/signup');

  useEffect(() => {
    setHref(withAttribution('/signup'));
  }, []);

  return (
    <Link href={href} className={className} onClick={() => track('cta_click', { location })}>
      {children}
    </Link>
  );
}
