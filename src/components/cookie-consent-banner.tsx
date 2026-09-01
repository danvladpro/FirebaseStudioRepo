"use client";

import { useEffect, useState } from 'react';
import { Cookie } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { LegalSheet } from '@/components/legal-sheet';
import { getConsent, setConsent, type ConsentState } from '@/lib/consent';
import { captureAttribution, clearAttributionStorage, getVisitorId } from '@/lib/attribution';
import { track } from '@/lib/track';

const OPEN_EVENT = 'nx-open-cookie-settings';

/** Re-open the banner (used by the "Cookie settings" links). */
export function openCookieSettings(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(OPEN_EVENT));
}

/**
 * Two-button cookie consent banner, shown to every visitor (no geo-targeting)
 * until they make a choice, and re-openable from the "Cookie settings" links.
 *
 * "Only necessary" must be exactly as easy as "Accept analytics" — same size,
 * same row, one click — or the consent is not valid in the EU.
 */
export function CookieConsentBanner() {
  const [visible, setVisible] = useState(false);
  const [current, setCurrent] = useState<ConsentState | null>(null);
  const [legalOpen, setLegalOpen] = useState(false);

  useEffect(() => {
    if (process.env.NEXT_PUBLIC_DISABLE_CONSENT_BANNER === '1') return;
    const existing = getConsent();
    setCurrent(existing);
    if (!existing) setVisible(true);

    const open = () => {
      setCurrent(getConsent());
      setVisible(true);
    };
    window.addEventListener(OPEN_EVENT, open);
    return () => window.removeEventListener(OPEN_EVENT, open);
  }, []);

  const choose = (choice: ConsentState) => {
    const previous = getConsent();
    setConsent(choice);
    if (choice === 'granted') {
      // Persist the ad attribution parsed on landing and mint the visitor id.
      captureAttribution();
      getVisitorId();
    } else {
      clearAttributionStorage();
    }
    // Only the first decision is a conversion-funnel signal; later toggles
    // from "Cookie settings" would just distort the accept/decline ratio.
    if (previous === null) track('consent_choice', { choice });
    setCurrent(choice);
    setVisible(false);
  };

  if (!visible) return null;

  return (
    <>
      <div
        role="dialog"
        aria-live="polite"
        aria-label="Cookie preferences"
        className="fixed inset-x-4 bottom-4 z-50 sm:inset-x-auto sm:left-4 sm:max-w-md"
      >
        <div className="rounded-lg border bg-card p-4 text-card-foreground shadow-lg">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 rounded-md bg-emerald-50 p-2 text-emerald-700">
              <Cookie className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="space-y-1 text-sm">
              <p className="font-semibold">Cookies on Ninja Shortcuts</p>
              <p className="text-muted-foreground">
                We use a couple of cookies to keep you signed in, and — only if you agree —
                anonymous analytics to see which of our ads work. No advertising or profiling
                cookies.{' '}
                <button
                  type="button"
                  onClick={() => setLegalOpen(true)}
                  className="underline underline-offset-2 hover:text-foreground"
                >
                  Privacy &amp; cookies
                </button>
              </p>
              {current && (
                <p className="text-xs text-muted-foreground">
                  Current choice: {current === 'granted' ? 'analytics allowed' : 'only necessary'}.
                </p>
              )}
            </div>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <Button variant="outline" onClick={() => choose('denied')}>
              Only necessary
            </Button>
            <Button onClick={() => choose('granted')}>
              Accept analytics
            </Button>
          </div>
        </div>
      </div>
      <LegalSheet isOpen={legalOpen} onOpenChange={setLegalOpen} />
    </>
  );
}
