"use client";

import { CONSENT_COOKIE } from './analytics';

/**
 * The visitor's cookie-banner choice.
 *
 * Stored in the `nx-consent` cookie, which is itself strictly necessary (it
 * only remembers the choice) and therefore needs no consent. Everything that
 * reads or writes the browser for analytics purposes — the visitor id, the
 * stored ad attribution, any future third-party tag — must check
 * `getConsent() === 'granted'` first.
 */
export type ConsentState = 'granted' | 'denied';

const MAX_AGE_SECONDS = 60 * 60 * 24 * 180; // 180 days
const CHANGE_EVENT = 'nx-consent-change';

export function getConsent(): ConsentState | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie
    .split('; ')
    .find((c) => c.startsWith(`${CONSENT_COOKIE}=`));
  const value = match?.slice(CONSENT_COOKIE.length + 1);
  return value === 'granted' || value === 'denied' ? value : null;
}

export function hasAnalyticsConsent(): boolean {
  return getConsent() === 'granted';
}

export function setConsent(value: ConsentState): void {
  if (typeof document === 'undefined') return;
  const secure = window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${CONSENT_COOKIE}=${value}; path=/; max-age=${MAX_AGE_SECONDS}; SameSite=Lax${secure}`;
  window.dispatchEvent(new CustomEvent<ConsentState>(CHANGE_EVENT, { detail: value }));
}

/** Subscribe to consent changes made elsewhere on the page. Returns an unsubscribe. */
export function onConsentChange(callback: (value: ConsentState) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (event: Event) => callback((event as CustomEvent<ConsentState>).detail);
  window.addEventListener(CHANGE_EVENT, handler);
  return () => window.removeEventListener(CHANGE_EVENT, handler);
}
