# Indexing recovery — phase 1

## Evidence
GSC export dated 2026-12-14: 8 clicks, 39 impressions over the last three months; 1 indexed and 2,512 not indexed as of December 7; 2,493 discovered but not indexed. The main sitemap reported 2,492 discovered URLs. The links report showed zero, which is not proof that no links exist. The cause of Google's crawl scheduling is not yet confirmed.

Source audit at f9ca0b46fc0c46cda0e5b2b759524a4142abb720: all 393 home.tools entries match actual tool routes. HomeClient uses a 24-item progressive reveal and scene tabs; most links are not available without interaction. Nav All Tools led to home; breadcrumb category pointed to a hash fragment. This is a confirmed crawlability weakness, not a proven sole cause of indexing failure.

## Changes
- Server-rendered /{locale}/tools and /{locale}/categories/{category} routes. Nine categories reuse scene data plus 17 explicit fallback assignments. All 393 tools remain accessible; no tool URLs are changed.
- Six published locales have localized category/intro copy and canonical/hreflang; three unpublished locales remain noindex.
- Home navigation, metadata, H1 and visible price/privacy FAQ; matching FAQ JSON-LD. Localized directory links. Tool breadcrumbs now target real pages.
- Sitemap gains 60 indexable directory/category URLs (6 x 10), without splitting the existing sitemap.
- Existing SEO checker extended; new HTTP HTML checker for local/preview verification.

## Before merge
Run npm ci, npm run check:seo, npx tsc --noEmit, npm run build, npm run test:address, and npm run check:seo:live -- http://localhost:3000 against a running production build. Check mobile layout and language switching. Check preview before production. Do not enable Address mode.

## Follow-up
GSC crawl stats, verified Googlebot/OAI-SearchBot logs, Vercel protection settings, real URL inspection, old subdomains and live canonical redirects remain to be verified by an authorized operator. Request indexing for a small sample only after deployment; measure actual indexing and impressions, not HTTP 200. No guarantee of ranking or AI citations. Prioritize existing HEIC, image size, domain age, redirect checker, PDF and developer tools; verify actual capabilities and keyword metrics before creating new pages. Keep current sitemap until data warrants splitting. No paid AI tracking or artificial backlinks.

No production deployment, GSC manipulation, Address changes, or new individual tool pages in this phase.

## Phase 2 — priority tool content and referral measurement

English-first keyword mapping and factual FAQs updated for 20 existing tools; all nine locale message files correct JWT signature verification and PNG DPI limitations. Actual code paths inspected; no current search-volume or KD numbers claimed. llms generator and output privacy/selected tool descriptions aligned; AI referral measurement emits only an allowlisted source and a route category to the existing GA4 property, not user tool input. Register event-scoped custom dimensions `ai_source` and `landing_route` in GA4 and verify in DebugView. Actual attribution, production crawl/indexing and full Next.js build remain pending. Redirect checker loading state reset after successful request; proxy results remain best effort.

Static cross-check on phase 2: 393 unique English titles and 393 unique English descriptions; all 20 selected FAQs present; all 393 llms-full tool summaries matched against home.tools after correction. Vercel check pending at review time. These checks do not replace npm build or actual crawl/GA4 validation.

## Phase 3 — acceptance hardening

Updated the underlying homepage FAQ strings in all nine message files instead of positional runtime substitutions. Replaced generic English priority FAQ prompts with 20 specific questions, corrected single-wave SVG limitation and guides, and removed an unused redirect-checker description key. Live checker now excludes script/style/comment payloads from HTML link checks, tests H1 and exact canonical/hreflang sets, and checks all 20 English priority routes plus sample unpublished routes. Added locale-less category redirect. No ranking claims, actual crawl/indexing and preview verification pending. Run the live checker against a local production build, because Vercel preview may deliberately send noindex.

## Phase 4 — release gate

Added a read-only GitHub Actions PR workflow using Node 24, npm ci, static SEO consistency, mock Address regression, production build, TypeScript validation, and local production HTTP/HTML checks. Real Address remains disabled and no production credentials or deployment commands are used. The live checker now also verifies selected 308 redirects, robots sitemap declaration, OAI-SearchBot rules and disabled Address availability when the flag is explicitly false. The workflow is a test gate, not a production release. A passing run is required before recommending merge; browser interaction and genuine GSC/GA4 verification remain separate.

First CI run (49137117620) failed at npm ci with EUSAGE: missing @emnapi/runtime and @emnapi/core 1.11.3. Second run (49137284746) passed all static SEO consistency checks; its npm lock-only diagnostic generated a reviewed diff. Applied that exact diff (Git blob prefix 5106b4c), including optional WASM bundle entries and peer flags; no existing package version or package.json dependency changed. Restored strict npm ci, with no automatic lock regeneration. Fresh CI build and HTTP tests still required.

## Phase 5 — successful acceptance and message cleanup

Commit 3345e24 passed npm ci, static SEO, mock Address regression, Next build (3895/3895 static pages), TypeScript and local production HTML checks, and Vercel reported success. GitHub Actions run 49137383985 is the evidence. Review of build logs found 120 MISSING_MESSAGE occurrences representing 48 locale/key combinations: missing optional ICO metadata keywords in nine locales; missing English-fallback blog titles/descriptions and disclaimers in de/fr/pt (13 keys per locale). Removed the unused ICO keywords lookup and populated only the missing preview keys from English; no newly published languages, no change to index policy. Added a static regression check and a build log guard for missing-message errors. The new commit must pass a fresh CI run; browser interactions, production deployment, GSC and GA4 measurements remain separate.
