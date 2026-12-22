# ExamRadar – RRB NTPC | Production handoff

A single Node.js 22+ web service serves the reference-style frontend and protected question APIs. No build system or npm runtime dependency is required. Supabase supplies Google OAuth and optional email OTP and persistent purchase/session records. Razorpay supplies payment checkout. The 71 prior-paper sets and 10 original mocks remain separate from the public folder. Includes 8,100 indexed questions, 1,000 premium explanations, timed/untimed tests, pause/resume, local history, fullscreen, sidebar and light/dark themes.

## 1. Start locally (Windows, macOS, Linux)

Install Node.js 22 or later. Extract the ZIP in a normal folder (not directly from inside the ZIP). Open terminal in the extracted folder.

```sh
npm run preview
```

Open http://localhost:3000. This command is **owner preview only**: binds to 127.0.0.1, exposes all 81 tests locally and explicitly disables auth and payments. Do not use it as the production start command. For API tests use `npm test`; for syntax checks use `npm run check`. Stop using Ctrl+C.

## 2. Before publishing or charging

- Confirm written permission to redistribute the third-party supplied PYQ compilation, including visual assets and credits, OR replace it with independently sourced papers licensed for public redistribution. `PYQ_REUSE_APPROVED=false` blocks access to all 71 papers by default on the server. The RRB exam is the question origin; About identifies supplied third-party compilations, while private/SOURCE_CREDITS.md preserves exact provenance. Restore any required public attribution before enabling PYQs. It is not appropriate to relabel the supplied PDFs as independently verified official downloads. Embedded ownership marks are unchanged. If permission is not obtained, keep the PYQ library closed; do not market it as available.
- Independently review all 1,000 paid questions and explanations for ambiguity, incorrect keys, outdated facts and difficulty. Check the source assets of all PYQs before public release. Do not claim independent verification before this is done.
- Fill merchant legal name, address, support email, and refund terms. Review the About policy page for accuracy and applicable consumer, data protection and tax rules. Use a real business address and active contact, not a placeholder. Set GSTIN only if applicable. Confirm the merchant identity, pricing inclusive of applicable taxes, 90-day access term and support commitments. The policy text is a starter, not legal advice.
- The confirmed selling price is ₹149 (14900 paise) for all 10 mocks for 90 days. Adjust `PRICE_PAISE` and `ACCESS_DAYS` before first live sale. Existing orders retain the originally purchased amount and duration.
- Keep the repository PRIVATE. Do not put the question bank in a public repo, static bucket, Vercel static deployment, or frontend bundle. Do not commit a populated `.env`.

## 3. Configure Supabase

1. Go to https://supabase.com/dashboard and create a project or use a deliberate existing project (the tables are prefixed `er_ntpc_`). Use a separate project if you want isolation from APFC.
2. In SQL Editor run the entire `supabase/schema.sql`. This creates server-only RLS-protected tables and an atomic payment update function. Confirm it succeeded without SQL errors. The schema does not change existing APFC tables.
3. Project Settings > API Keys: copy the project URL, legacy `anon` key and legacy `service_role` key into `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`. The latter is privileged; never expose it in the browser. This code uses legacy keys (not `sb_secret_` in an Authorization Bearer header).
4. For Google sign-in follow `GOOGLE_SETUP.md`. Optional fallback: Authentication > Providers > Email: enable email login, email confirmations and signups. Under URL configuration set Site URL to your final HTTPS Render/custom domain.
5. Only if using email OTP: Authentication > Email Templates: edit Magic Link and Confirm signup templates to display `{{ .Token }}` (e.g., `Your ExamRadar sign-in code: {{ .Token }}`). Users enter the code, not a magic link. Test both new and returning users. OTP expiry and send cooldown are controlled by Supabase.
6. Only if using email OTP: Configure custom SMTP under Authentication > SMTP Settings. Use a verified sending domain and a provider such as Brevo, Resend, Postmark or your existing provider. Copy SMTP host, port, login and password from the provider into Supabase, not into this app. Set sender name ExamRadar and a verified sender address. Add SPF/DKIM and any required DNS records as specified by your email provider. Supabase's default mail service is limited and not suitable for public signups. Disable email link tracking if needed. Test delivery to Gmail and another provider.
7. Check RLS remains enabled. There must be no public policies granting access to either table or the RPC. Server uses the service key. Review Auth rate limits for your public audience and SMTP volume. The app has single-instance in-memory OTP/order limits in addition to provider limits.
8. Session cookies are opaque, HttpOnly, SameSite=Lax, Secure on HTTPS, 7-day expiration. Server keeps hashes only; logout deletes session. Entitlement is checked from paid/unexpired orders. Periodically delete expired sessions in SQL Editor: `delete from public.er_ntpc_sessions where expires_at < now();` Do not delete payment records casually; follow retention requirements.

Official guides: https://supabase.com/docs/guides/auth/auth-email-passwordless and https://supabase.com/docs/guides/auth/auth-smtp

## 4. Configure Razorpay – TEST mode first

1. Log in at https://dashboard.razorpay.com with your existing merchant account. Ensure business/KYC approvals and website review for the actual NTPC domain are completed as required for live collection.
2. Switch to Test Mode. Settings / API Keys: generate/copy key ID (`rzp_test_...`) and secret. Populate `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`. Keep `PAYMENT_MODE=test`. Use `TEST_EMAILS` as a comma-separated list of your own approved testing emails. Test payments do not entitle live-mode access.
3. Create a strong independent webhook secret with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Set `RAZORPAY_WEBHOOK_SECRET` to the same string as the dashboard webhook secret; not the API key secret.
4. After hosting, Settings > Webhooks: add `https://YOUR-DOMAIN/api/webhook`. Enable `payment.captured`, `order.paid`, and `refund.processed` (also `payment.refunded` if offered). Select the same payment mode. Enable automatic capture under your account payment capture settings, or capture payments manually in dashboard before access is delivered.
5. Checkout uses orders created on the server, validates the signature, then fetches the payment from Razorpay and checks order ID, currency, captured status and amount. The webhook verifies raw-body signature and updates the matching order atomically. The Purchase history screen has a Check payment status button for recovery. Full refunds revoke that order's access; a separate valid purchase still grants access. Partial refunds retain access unless you decide on a different policy and adapt the code. Use Razorpay Dashboard for refunds and receipts; there is no separate invoice engine.
6. Use approved tester email, complete a test payment with Razorpay's official test instrument, check unlock, then test failed payment, refresh, logout/login, duplicate webhook delivery, full refund and cross-user denial. Verify payment rows in Supabase and webhook deliveries in Razorpay. Real provider testing is your responsibility before launch.

Official guides: https://razorpay.com/docs/payments/payment-gateway/quick-integration/integration-steps and https://razorpay.com/docs/webhooks

## 5. Deploy to Render (recommended, one service)

Do not deploy the entire ZIP as static files. It contains private question files. The server serves an explicit public-file allowlist.

1. Create a NEW PRIVATE GitHub repo, e.g. `examradar-ntpc`. Keep existing APFC deployment separate unless you deliberately plan a migration.
2. From this folder run:

```sh
git init
git add .
git commit -m "ExamRadar NTPC production release"
git branch -M main
git remote add origin https://github.com/YOUR_USERNAME/examradar-ntpc.git
git push -u origin main
```

`.gitignore` excludes `.env`; `.env.example` contains placeholders and can be committed. If you had already added `.env` to Git, remove from tracking and rotate any real exposed secret. The private question files are intentionally committed only to the private repository.

3. Render Dashboard > New > Web Service > connect the private GitHub repo. Runtime Node, Build `npm install --omit=dev`, Start `npm start`, Health Check `/healthz`. Node 22.16.0 or current supported 22 LTS. Alternatively use included `render.yaml` via Blueprint and populate all its requested env variables. Use one web instance initially. Choose a service plan suitable for expected traffic; avoid sleeping during the exam period if continuous access matters.
4. In Environment set keys from `.env.example`. `NODE_ENV=production`, `LOCAL_PREVIEW=false`, `PUBLIC_BASE_URL=https://YOUR-ACTUAL-RENDER-HOST.onrender.com` (no trailing path). Render sets `PORT` automatically; do not force 3000 there. Set the three launch approvals to false initially. Add real `REFUND_POLICY` and `SUPPORT_EMAIL`, merchant name/address, Razorpay keys and Supabase keys. Set `PRICE_PAISE=14900`, `ACCESS_DAYS=90`. Use same exact canonical domain in browser, Supabase, payment dashboard and webhook. If later using a custom domain, update all four configurations and verify HTTPS. `PUBLIC_BASE_URL` is required for POST origin checking, SEO and share links.
5. Deploy, open `/healthz` (should be {"ok":true}), open the home page, verify `/api/papers/premium-01` returns 403 signed out and `/.env` and `/private/papers/premium-01.json` return 404. Check browser console and mobile screens. Verify Google login (and email OTP if enabled) and real test mode flow. Do not use `npm run preview` in Render.
6. To publish the PYQs, set `PYQ_REUSE_APPROVED=true` only after confirming permission/rights and checking data. To accept live payments, complete all approvals and replace test credentials with matching LIVE mode values (key ID `rzp_live_...`, new secret, live webhook secret and URL). Set `PAYMENT_MODE=live`, `PREMIUM_CONTENT_APPROVED=true`, `LAUNCH_APPROVED=true`. Keep LOCAL_PREVIEW=false. Redeploy and test a small authorized live purchase and refund, verifying account balance, receipt and delivery. Existing test orders are excluded from live access. If a live issue appears, immediately set `LAUNCH_APPROVED=false` to stop new purchases; existing valid entitlements remain accessible. If changing live keys, keep webhook configuration synchronized.

Render guides: https://render.com/docs/web-services and https://render.com/docs/configure-environment-variables

## 6. Environment reference

The support email and test email are preconfigured as mdarbaz0963@gmail.com. The business name and address still require confirmation from the Razorpay merchant profile; the dashboard greeting alone does not verify the legal merchant name. Use a new Render service, `examradar-ntpc`, separate from any APFC service.

See `.env` (safe placeholder copy) and `.env.example`. Fill ONLY secrets on your private machine / Render dashboard. No private keys in frontend. SMTP secrets live in Supabase dashboard. Google client ID and secret are configured in Supabase, not in .env. No Google Analytics, advertising pixel, extra Vercel or database password is required. The optional TELEGRAM_URL and INSTAGRAM_URL placeholders are reserved for future integration; current share button uses canonical website URL. Price is in paise. `LOCAL_PREVIEW` is strictly loopback and unavailable in production. `PAYMENT_MODE=test` permits approved tester emails only. Live checkout fails closed when missing merchant data, keys, HTTPS or launch approvals. Separate PYQ permission gate defaults closed. Use a real refund policy; its placeholder is a starter.

## 7. Operating and marketing

See `MARKETING.md` for copy, channel sequence and measurement plan. Share only features actually available on the hosted site. The SEO title, meta description, canonical, OG preview, sitemap, robots, share button and favicon are included. Crawling is discouraged before launch; submit your final sitemap to Google Search Console after launch. The preview image uses an AI-generated illustrative aspirant, not an actual customer testimonial. No fake user counts, official affiliation, guaranteed results or manufactured reviews.

## 8. Security, tests and known limitations

- `npm test` exercises HTTP endpoints against simulated providers: gates, private-file denial, CSRF-origin validation, OTP sign-in, server-set price, cross-account payment denial, forged signature, mismatched amount, authorized-only payment, captured unlock, refund revocation, logout. SQL constraints and the actual external services require real deployment testing.
- All 81 paper files have 100 questions and four options, with the original keys/data unchanged. Source question-level accuracy has not been independently audited. Browser UI tested in an isolated document; localhost browser navigation is blocked by the execution environment. HTTP server tested locally. Production payments, real SMTP, actual Supabase SQL, hosted CSP compatibility and cross-device login have not been exercised with real accounts.
- Authorized purchasers receive the current paper and answer data so the existing simulator can score locally. They can inspect or copy that paper; server-side authorization is not DRM. No unpaid user can fetch paid papers from the public API. No proctoring/official rank. If stronger protection is required, separate question delivery and server-side answer submission/scoring into a later release. Local attempts are browser-specific and can be modified by that browser user; purchase rights are server-side, not local. Avoid sharing one browser profile among users if history privacy matters. No cloud attempt sync.
- The `.env` in the archive contains placeholders only. No real service is activated or marketing published by this handoff. Check logs and uptime during launch, maintain support, periodically audit question corrections, rotate secrets if exposed, and back up database securely. Do not use old standalone HTML for selling: that file includes all premium content.

### Launch offer
The checkout charges ₹149 for 90 days (`PRICE_PAISE=14900`, `ACCESS_DAYS=90`). The homepage and Target Series use a struck-through ₹299 labelled **planned regular price** (`REFERENCE_PRICE_PAISE=29900`), not a claim of prior sales. Keep this comparison only if ₹299 is genuinely your planned regular price; set the reference to 0 to hide it. The legal merchant name and business address remain unconfirmed.


## Homepage design revision
Reference-inspired full-width railway cover, with live HTML headline, price, buttons and checklist. No change to payment, Google authentication, access controls, or question data.
