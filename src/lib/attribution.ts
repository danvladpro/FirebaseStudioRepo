"use client";

import type { Attribution } from './types';
import { ATTRIBUTION_KEY, ATTRIBUTION_PARAMS, VISITOR_ID_KEY } from './analytics';
import { getConsent, hasAnalyticsConsent } from './consent';

/**
 * Where did this visitor come from?
 *
 * Three tiers, in order of preference when reading:
 *  1. `sessionStorage['nx-attrib']` — written only after the visitor accepted
 *     analytics. Survives full page reloads within the tab.
 *  2. In-memory `pending` — parsed from the URL on the first page load of this
 *     document. Survives client-side navigation (Next `<Link>`), which is how
 *     an ad visitor normally reaches `/signup`. Needs no consent: nothing is
 *     stored on the device.
 *  3. The current URL — the landing CTAs forward the attribution query string
 *     to `/signup`, so a full reload there still carries it.
 */

const MAX_VALUE_LENGTH = 200;

let pending: Attribution | null = null;
let parsedThisLoad = false;

function clip(value: string | null): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim().slice(0, MAX_VALUE_LENGTH);
  return trimmed || undefined;
}

function externalReferrerHost(referrer: string): string | undefined {
  if (!referrer) return undefined;
  try {
    const host = new URL(referrer).hostname.replace(/^www\./, '');
    if (!host || host === window.location.hostname.replace(/^www\./, '')) return undefined;
    return host.slice(0, MAX_VALUE_LENGTH);
  } catch {
    return undefined;
  }
}

/**
 * Pure parser. Returns `null` when the URL and referrer carry nothing that
 * tells us where the visitor came from (a "direct" visit).
 */
export function parseAttribution(search: string, referrer: string, path: string): Attribution | null {
  const params = new URLSearchParams(search);
  const source = clip(params.get('utm_source')) ?? clip(params.get('ref'));
  const medium = clip(params.get('utm_medium'));
  const campaign = clip(params.get('utm_campaign'));
  const content = clip(params.get('utm_content'));
  const term = clip(params.get('utm_term'));
  const gclid = clip(params.get('gclid'));
  const liFatId = clip(params.get('li_fat_id'));
  const referrerHost = externalReferrerHost(referrer);

  // Infer a source from the click id when the ad platform didn't add utm tags.
  const inferredSource =
    source ?? (gclid ? 'google-ads' : liFatId ? 'linkedin-ads' : referrerHost);

  if (!inferredSource && !campaign && !gclid && !liFatId) return null;

  return {
    source: inferredSource,
    medium: medium ?? (gclid || liFatId ? 'cpc' : undefined),
    campaign,
    content,
    term,
    gclid,
    liFatId,
    referrer: referrerHost,
    landingPath: path.slice(0, MAX_VALUE_LENGTH),
    consent: getConsent() ?? 'unknown',
    capturedAt: new Date().toISOString(),
  };
}

function readStored(): Attribution | null {
  try {
    const raw = sessionStorage.getItem(ATTRIBUTION_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as Attribution;
  } catch {
    return null;
  }
}

function persist(attribution: Attribution): void {
  try {
    if (!sessionStorage.getItem(ATTRIBUTION_KEY)) {
      sessionStorage.setItem(ATTRIBUTION_KEY, JSON.stringify(attribution));
    }
  } catch {
    // Storage blocked (private mode, enterprise policy). Tier 2 still works.
  }
}

/**
 * Called on the first mount of every page load (and again when the visitor
 * accepts analytics). First-touch: the in-memory copy is taken once per
 * document, the stored copy once per tab session.
 */
export function captureAttribution(): Attribution | null {
  if (typeof window === 'undefined') return null;

  if (!parsedThisLoad) {
    parsedThisLoad = true;
    pending = parseAttribution(window.location.search, document.referrer, window.location.pathname);
  }

  if (hasAnalyticsConsent()) {
    const stored = readStored();
    if (stored) return stored;
    if (pending) {
      const withConsent: Attribution = { ...pending, consent: 'granted', visitorId: getVisitorId() };
      persist(withConsent);
      return withConsent;
    }
  }

  return pending;
}

/** The attribution to attach to a new account, or `null` for a direct visit. */
export function readAttribution(): Attribution | null {
  if (typeof window === 'undefined') return null;

  const stored = hasAnalyticsConsent() ? readStored() : null;
  const fromUrl = parseAttribution(window.location.search, document.referrer, window.location.pathname);
  const best = stored ?? pending ?? fromUrl;
  if (!best) return null;

  return {
    ...best,
    consent: getConsent() ?? 'unknown',
    visitorId: hasAnalyticsConsent() ? getVisitorId() : undefined,
  };
}

/** Random per-browser id. Created and returned only with analytics consent. */
export function getVisitorId(): string | undefined {
  if (typeof window === 'undefined' || !hasAnalyticsConsent()) return undefined;
  try {
    const existing = localStorage.getItem(VISITOR_ID_KEY);
    if (existing) return existing;
    const id = crypto.randomUUID();
    localStorage.setItem(VISITOR_ID_KEY, id);
    return id;
  } catch {
    return undefined;
  }
}

/** Remove everything analytics-related from the device (consent withdrawn). */
export function clearAttributionStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(VISITOR_ID_KEY);
    sessionStorage.removeItem(ATTRIBUTION_KEY);
  } catch {
    // ignore
  }
}

/**
 * Forward the attribution parameters of the current page onto an internal
 * link, e.g. `/signup` → `/signup?utm_campaign=…&gclid=…`. Uses no storage,
 * so it works for visitors who declined analytics.
 */
export function withAttribution(href: string): string {
  if (typeof window === 'undefined') return href;
  const current = new URLSearchParams(window.location.search);
  const forwarded = new URLSearchParams();
  for (const key of ATTRIBUTION_PARAMS) {
    const value = current.get(key);
    if (value) forwarded.set(key, value.slice(0, MAX_VALUE_LENGTH));
  }
  const query = forwarded.toString();
  if (!query) return href;
  return href.includes('?') ? `${href}&${query}` : `${href}?${query}`;
}
