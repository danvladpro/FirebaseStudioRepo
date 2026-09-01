"use client";

import type { MouseEvent, ReactNode } from 'react';
import { openCookieSettings } from '@/components/cookie-consent-banner';

/**
 * The "cookie settings link" the privacy policy promises. Rendered as an
 * anchor so it inherits the surrounding link styles (e.g. the landing
 * footer's `.footer-col a` rules); the click re-opens the consent banner.
 */
export function CookieSettingsLink({
  className,
  children = 'Cookie settings',
}: {
  className?: string;
  children?: ReactNode;
}) {
  const handleClick = (e: MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    openCookieSettings();
  };

  return (
    <a href="#cookie-settings" className={className} onClick={handleClick}>
      {children}
    </a>
  );
}
