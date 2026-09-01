# Cookie consent banner + first-party ad conversion tracking

**Date:** 2026-09-01
**Status:** Phases 1–2 implemented (branch `claude/cookie-banner-conversion-tracking-s5gzfh`); phases 3–4 pending

## Goal

Answer these questions, for free, without a third-party consent-management vendor:

| # | Question | Funnel step |
|---|---|---|
| 1 | How many visits did the ad send? | `landing_view` (by campaign / source) |
| 2 | How many of those signed up? | `signup_completed` |
| 3 | How many finished onboarding (email verified + survey)? | `survey_completed` |
| 4 | How many completed the keyboard primer? | `primer_completed` |
| 5 | How many completed the free challenge? | `free_challenge_completed` |
| 6 | How many completed the free drill? | `free_drill_completed` |
| 7 | How many started checkout, and how many paid? | `checkout_started`, `purchase_completed` |
| 8 | Why do visitors *not* sign up? | drop-off between steps + a one-click exit poll |

…while staying compliant for EU, UK, US and Canadian visitors, and collecting nothing beyond functional data and these conversion metrics.

## Current state (what the code already gives us)

- **No analytics anywhere.** No `gtag`, no `next/script`, no cookies besides the functional `auth-present` (middleware) and shadcn's `sidebar_state`.
- **Privacy policy is ahead of the code.** `src/lib/legal-content.tsx` §3, §4 and §7 already say analytics cookies are *consent-only*, that there is a *cookie banner* and a *cookie settings link*, and that Google Analytics may be used with IP anonymisation. None of that exists in the UI yet. The policy also states "we do **not** use advertising, tracking, or profiling cookies" — this constrains Phase 4 (see below).
- **Every post-signup funnel step already hits the server:**
  - signup → `createUserProfile` (server action, both email and Google paths)
  - survey → client `updateDoc` in `src/app/survey/page.tsx` (also writes a useless `analytics: { os, browser, country: 'Not Detected' }`)
  - primer → client `updateDoc` in `src/components/before-you-start.tsx`
  - free challenge (`free-trial`) / free drill (`free-trial-drill`) → `updateUserPerformance` (server action)
  - checkout → `createCheckoutSession` (server action)
  - payment → `src/app/api/stripe/webhook/route.ts` → `grantPremiumAccess`
- **Admin flag exists:** `userProfile.preview === true` is already treated as admin in `home-page-client.tsx`. We can reuse it to gate a metrics page.
- **Firestore rules** already deny everything except the user's own doc and support-ticket creation, so new server-only collections are locked down by default.
- **Hosting:** Firebase App Hosting, `maxInstances: 1`. No reliable free geo-IP header in this stack.

> **Note on the CLAUDE.md free-drill ID:** CLAUDE.md says the free drill is `strikethrough-undo`, but `home-page-client.tsx` and `drills.ts` use `free-trial-drill`. The tracking should key off `free-trial-drill`; CLAUDE.md should be corrected as part of this work.

## Key design decisions

### 1. Build a tiny banner ourselves; no CMP vendor

Two buttons, one cookie. A consent-management platform earns its price when you have dozens of third-party tags to classify; we will have at most one (Phase 4). A ~120-line React component is enough and is what the privacy policy already describes.

### 2. Show the banner to **everyone**, not by region

The user suggested "US, Canada, EU… or a generic one". Generic wins:

- There is no free, reliable country signal in App Hosting without adding a geo-IP lookup (extra dependency, extra data processing to disclose).
- A single behaviour is trivially auditable and never wrong for someone travelling / on a VPN.
- The ad-traffic landing page is where attribution is captured, so the banner must appear on `/` for every visitor anyway.

### 3. Most of the funnel needs **no consent at all**

Consent is required for *storing or reading things on the visitor's device* that are not strictly necessary (ePrivacy / GDPR), and for non-essential *cookies*. It is **not** required to:

- count a page view server-side with no identifier stored on the device (this is the Plausible / Fathom model);
- record, on an account the user created, that *they* signed up, completed the survey, finished the primer, passed the free challenge, or paid. That is first-party usage data under contract / legitimate interest, which §3 of the policy already covers.

So the split is:

| Data | Consent needed? | Mechanism |
|---|---|---|
| Ad visit counts by campaign (aggregate, no id) | No | `POST /api/track` → Firestore counter |
| Funnel steps on the user's own profile | No | existing server actions + webhook |
| Remembering the consent choice itself | No (strictly necessary) | `nx-consent` cookie |
| Linking *this browser's* ad click to the account that later signs up (attribution on the profile) | **Yes** | `sessionStorage` written only after consent; URL-forwarding fallback (see §4) |
| Anonymous visitor id for deduplicating visits / linking landing → signup | **Yes** | `localStorage` `nx-vid` only after consent |
| Google Ads / GA tag (Phase 4) | **Yes** | script injected only after consent, Consent Mode v2 |

### 4. Attribution: consent-gated storage + a no-storage fallback

On `/`, parse `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`, `gclid` (Google Ads), `li_fat_id` (LinkedIn Ads), `ref` and `document.referrer`.

- **Always** (no consent needed): the landing view is counted with `{ source, campaign }` taken straight from the URL. Nothing is stored on the device.
- **After "Accept"**: the parsed attribution is written to `sessionStorage['nx-attrib']` (first-touch; never overwritten within the session) plus a random `nx-vid` in `localStorage`. On signup both are sent to `createUserProfile` and stored on the profile.
- **Fallback for "Only necessary"**: the landing page's signup links (`landing-hero-cta.tsx`, the pricing CTAs, the footer "Sign Up") forward the current query string (`/signup?utm_campaign=…&gclid=…`). The signup page reads attribution from its own URL. No storage is touched, so no consent is needed, and most ad visitors still get attributed because they click the primary CTA. Visitors who wander to `/help` first and then sign up are counted as `direct`; acceptable.

### 5. Store the funnel **on the profile** plus **daily counters**, not an events log

Per-user timestamps make "did this user pay?" a field read, and daily counters make totals a single document read. Both are cheap in Firestore. A raw `events` collection is deliberately *not* in v1; add it later only if per-session analysis is actually needed.

## Data model

### `users/{uid}` — new server-only fields

```ts
// src/lib/types.ts
export interface Attribution {
  source?: string;     // utm_source, or 'google-ads' when only gclid is present, or 'direct'
  medium?: string;
  campaign?: string;
  content?: string;
  term?: string;
  gclid?: string;
  liFatId?: string;    // LinkedIn Ads click id (li_fat_id)
  referrer?: string;   // hostname only
  landingPath?: string;
  visitorId?: string;  // only when consent was granted
  consent: 'granted' | 'denied' | 'unknown'; // banner state at signup time
  capturedAt: string;  // ISO
}

export interface FunnelTimestamps {
  signedUpAt?: string;
  surveyCompletedAt?: string;       // implies email verified (survey sits behind the verify gate)
  primerCompletedAt?: string;
  freeChallengeCompletedAt?: string; // first 100% on 'free-trial'
  freeDrillCompletedAt?: string;     // first 100% on 'free-trial-drill'
  checkoutStartedAt?: string;
  paidAt?: string;
  paidPlan?: 'one-week' | 'one-month';
}

// added to UserProfile:
attribution?: Attribution;
funnel?: FunnelTimestamps;
```

The existing `analytics` field written by the survey page is dropped (it is unused and the `country: 'Not Detected'` value is noise). `os` / `browser` are folded into `attribution` if we want them at all; probably we don't.

`firestore.rules`: add `attribution` and `funnel` to the set of keys the client may not create or change, alongside `preview`, `subscription`, `signUpMethod`.

### `metrics/{YYYY-MM-DD}` and `metrics/all-time` — server-only counters

```
metrics/2026-09-01
  landingViews: 42
  landingViewsBySource:   { google: 30, direct: 10, linkedin: 2 }
  landingViewsByCampaign: { sept_launch: 28, "(none)": 14 }
  consentGranted: 25
  consentDenied: 9
  ctaClicks: 20
  signupViews: 15
  signups: 8
  signupsByCampaign: { sept_launch: 6, "(none)": 2 }
  surveyCompleted: 6
  primerCompleted: 4
  freeChallengeCompleted: 3
  freeDrillCompleted: 3
  checkoutStarted: 2
  purchases: 1
  purchasesByPlan: { one-month: 1 }
  revenueCents: 999
  exitPoll: { "too-expensive": 1, "just-looking": 3, "no-time": 0, "other": 1 }
```

Written only with the Admin SDK using `FieldValue.increment`, so a client never touches it; rules deny `metrics/**` (the default deny already does). Map keys are sanitised (`[a-z0-9_-]`, max 40 chars, else `"(other)"`). Firestore's ~1 write/sec/doc soft limit is far above current traffic; if the ad ever sends hundreds of hits a minute, shard the daily doc.

## Components and modules

### New

| File | Purpose |
|---|---|
| `src/lib/consent.ts` | `getConsent(): 'granted' \| 'denied' \| null`, `setConsent(v)` (writes `nx-consent` cookie, 180 days, `SameSite=Lax`, `path=/`), `onConsentChange(cb)` via a `CustomEvent`. Client-only. |
| `src/lib/attribution.ts` | `parseAttribution(url, referrer)`, `captureAttribution()` (writes `sessionStorage` only if consent granted), `readAttribution()` (sessionStorage → URL fallback → `undefined`), `withAttribution(href)` to forward the query string onto CTA links. |
| `src/lib/track.ts` | `track(name, props)` — `fetch('/api/track', { keepalive: true })`. Never throws. Sends `visitorId` only if consent is granted. |
| `src/app/api/track/route.ts` | Public POST. Zod-validated allow-list of anonymous events: `landing_view`, `consent_choice`, `cta_click`, `signup_view`, `exit_poll`. Increments `metrics/{today}` and `metrics/all-time`. Rejects anything else. Caps string lengths. |
| `src/lib/funnel.ts` (server-only) | `recordFunnelStep(uid, step, extra?)` — reads the profile, writes the timestamp **only if absent** (idempotent), and increments the matching daily + all-time counters in one batch. Shared by every server action below and by the webhook. |
| `src/app/actions/track-funnel-step.ts` | Thin server action: verifies the ID token, then calls `recordFunnelStep` for the two client-originated steps (`survey_completed`, `primer_completed`). |
| `src/components/cookie-consent-banner.tsx` | Bottom sheet, emerald/white palette, two equal-weight buttons **"Accept analytics"** / **"Only necessary"** (equal prominence is required in the EU: no dark patterns). Link to the legal sheet. Hidden once `nx-consent` is set. Also exports `openCookieSettings()` so it can be reopened. |
| `src/components/cookie-settings-link.tsx` | Text link that reopens the banner. Placed in the landing footer and in `user-menu.tsx`. Satisfies the "cookie settings link" the policy promises. |
| `src/components/attribution-capture.tsx` | Zero-UI client component mounted in `layout.tsx`: on first mount captures attribution and fires `landing_view` (only on `/`) and `signup_view` (only on `/signup`). |
| `src/app/admin/metrics/page.tsx` + `src/app/actions/get-metrics.ts` | Phase 3. Gated on `preview === true` (server-side check via token). Renders last 30 days as a funnel table and a by-campaign table using the existing `recharts` dependency. |

### Modified

| File | Change |
|---|---|
| `src/app/layout.tsx` | Mount `<AttributionCapture />` and `<CookieConsentBanner />` inside `AuthProvider` (banner needs nothing from auth, but the legal-sheet link does). |
| `src/components/landing/landing-hero-cta.tsx`, `landing-content.tsx` (pricing CTAs, footer), `landing-nav.tsx` (Sign Up Free) | Wrap signup hrefs in `withAttribution()`; fire `cta_click` on click. Landing styles for the banner go in `landing.module.css` **only if** the banner is landing-specific; it is not, so it uses Tailwind in its own component (it renders outside `.page`). |
| `src/app/signup/page.tsx`, `src/components/google-sign-in-button.tsx` | Pass `readAttribution()` and `getConsent()` into `createUserProfile`. |
| `src/app/actions/create-user-profile.ts` | Accept optional `attribution`; on **first** creation, store `attribution` (sanitised, all strings capped) and call `recordFunnelStep(uid, 'signup_completed')`. Returning-user calls stay no-ops. |
| `src/app/survey/page.tsx` | Replace the `analytics` field with a call to `trackFunnelStep(token, 'survey_completed')` after the profile update succeeds. |
| `src/components/before-you-start.tsx` | After `primerCompleted: true` is written, call `trackFunnelStep(token, 'primer_completed')`. |
| `src/app/actions/update-user-performance.ts` | Inside the transaction result: if `setId === 'free-trial'` and this is the first `bestScore === 100`, record `free_challenge_completed`; same for `free-trial-drill` → `free_drill_completed`. |
| `src/ai/flows/create-checkout-session.ts` | `recordFunnelStep(userId, 'checkout_started')` after the session is created. Also put `utm_campaign` from the profile into the Stripe session `metadata` so revenue can be tied to a campaign inside Stripe too. |
| `src/app/api/stripe/webhook/route.ts` | In `grantPremiumAccess`: `recordFunnelStep(userId, 'purchase_completed', { plan, amountCents: session.amount_total })`. Idempotent, so Stripe retries are safe. |
| `firestore.rules` | Deny client writes to `attribution` / `funnel`. |
| `src/lib/types.ts` | Add `Attribution`, `FunnelTimestamps`, extend `UserProfile`. |
| `src/lib/legal-content.tsx` | §2 "Usage data": add *ad-campaign attribution (which campaign brought you here)*. §7: name the `nx-consent` cookie as strictly necessary, describe `nx-vid` / `nx-attrib` as consent-only analytics storage, keep the "no advertising cookies" sentence **until Phase 4 is actually shipped**, then reword. |
| `CLAUDE.md` | Fix the free-drill ID; add a short "Analytics & consent" section pointing at `consent.ts`, `track.ts`, `funnel.ts`, and the rule *never load a third-party tag without checking `getConsent() === 'granted'`*. |

## Banner behaviour (spec)

- Renders on every route until `nx-consent` exists. Fixed bottom, full-width on mobile, a card bottom-left on desktop. Does not block interaction with the page (no modal; ePrivacy does not require a wall and a wall hurts the ad landing conversion we are trying to measure).
- Copy (draft): *"We use a couple of cookies to keep you signed in, and — only if you agree — anonymous analytics to see which of our ads work. No advertising or profiling cookies."* Buttons: **Accept analytics** · **Only necessary** · link **Privacy & cookies** (opens `LegalSheet`).
- Either click sets the cookie, fires `consent_choice`, hides the banner. On "Accept" it immediately calls `captureAttribution()` so a visitor who arrived from the ad and accepts a few seconds later is still attributed.
- "Cookie settings" link (footer + user menu) reopens the banner pre-set to the current choice. Switching to "Only necessary" clears `nx-vid` and `nx-attrib`.
- Signed-in users see it too if they have never answered (e.g. first visit was straight to `/login`). This is the "banner for people who log in" case; it is the same component.
- Not shown in `npm run dev` when `NEXT_PUBLIC_DISABLE_CONSENT_BANNER=1` (dev convenience only).

## "Why don't they sign up?" (question 8)

Two cheap, consent-free signals; both aggregate only:

1. **Drop-off arithmetic** from the counters: `landingViews → ctaClicks → signupViews → signups`. If most loss is landing→CTA the page copy is the problem; if it is signupView→signup the form is (e.g. people bounce at password confirmation, or Google is blocked at work).
2. **Exit poll on `/signup`** (desktop only, via a `mouseleave` on `document` toward the top of the viewport, once per session, in memory): a single row of chips — *Just looking · Too expensive · Not sure it's for me · Prefer not to make an account* — plus "Skip". One click → `exit_poll` → counter. No free-text field, so there is nothing personal to store.

Optional later: section-reached counters on `/` via `IntersectionObserver` (`features`, `benefits`, `pricing`), to see how far down the page ad visitors scroll before leaving.

## Phase 4 (optional): feeding conversions back to the ad platform

The plan above tells *you* what happened. It does **not** tell Google Ads / LinkedIn Ads which clicks converted, which is what their bidding optimises on. If that is wanted:

- **Google Ads:** either (a) load `gtag.js` only after consent with Consent Mode v2 defaults set to `denied`, and fire `sign_up` and `purchase` conversion events; or (b) **server-side offline conversion upload** using the `gclid` already stored on the profile — no script, no cookie, done from a small scheduled job or straight from the webhook. (b) is the better fit for this app: it works even for "Only necessary" visitors *if* the gclid came through the URL-forwarding fallback, and it keeps the client bundle clean. It still needs a legal-basis note in the policy.
- **LinkedIn Ads:** Conversions API with the stored `li_fat_id`, same shape as (b).
- In both cases the policy sentence "we do not use advertising, tracking, or profiling cookies" must be revised **before** shipping (a). It stays true under (b).

Ad platforms in use: Google Ads and LinkedIn Ads (confirmed 2026-09-01).

## Phases and effort

| Phase | Scope | Rough size |
|---|---|---|
| 1 | `consent.ts`, banner, cookie-settings link, legal text, `layout.tsx` | ~½ day |
| 2 | `attribution.ts`, `track.ts`, `/api/track`, `funnel.ts`, all server-action / webhook hooks, rules, types, CTA link forwarding, drop survey `analytics` field | ~1 day |
| 3 | Admin metrics page + exit poll | ~½ day |
| 4 | Ad-platform conversion feedback (offline upload preferred) | ~½ day, after the platform is confirmed |

Phases 1 and 2 ship together (a banner with nothing behind it is pointless; tracking without the banner is non-compliant for EU visitors who accept). 3 and 4 are independent follow-ups.

## Verification (repo has no test framework)

- `npm run typecheck` clean for every touched file (grep past the three known pre-existing errors).
- Dev server walk-through:
  1. Open `/?utm_source=google&utm_campaign=test&gclid=abc` in a private window → banner shows; `metrics/{today}.landingViews` and `landingViewsByCampaign.test` increment; nothing in `sessionStorage`.
  2. Click **Only necessary** → cookie set, banner gone, `consentDenied` incremented. Click the hero CTA → URL is `/signup?utm_source=…`. Sign up → profile has `attribution.campaign === 'test'`, `attribution.consent === 'denied'`, no `visitorId`; `funnel.signedUpAt` set; `signups` and `signupsByCampaign.test` incremented.
  3. Repeat with **Accept analytics** → `nx-vid` in `localStorage`, `nx-attrib` in `sessionStorage`; navigate to `/help` then `/signup` (no query) → attribution still attached.
  4. Complete survey → primer → free challenge → free drill → each timestamp appears exactly once; re-running the free drill does not double-count.
  5. Stripe test checkout → `checkoutStartedAt`, then after webhook `paidAt`, `paidPlan`, `purchases`, `revenueCents`. Re-deliver the webhook from the Stripe dashboard → no double count.
  6. As a non-admin, `/admin/metrics` returns 404/redirect; as `preview: true` it renders.
  7. Firestore rules: attempt `updateDoc(users/uid, { funnel: {...} })` from the client → permission denied.

## Out of scope

- Session replay, heatmaps, per-page timing, any third-party analytics SDK in the bundle.
- Geo-targeting the banner.
- Retroactive attribution for existing users.
