# Web App — Before Launch Checklist

**Checked: 41 / 60**

SMS provider: **MSG91** (Auth Send SMS hook + `send-notification`). Payments: **Easebuzz, live** since 2026-12-17 (`EASEBUZZ_ENV=prod` on the production Supabase project). The 2026-12-26 payment hardening is written but **not deployed**. Payment and secrets items were updated on 2026-12-26 from the repo and `docs/MEMORY.md`; the other items keep their earlier evidence (source, `.gitignore`, browser checks).

## What's blocking 100%

1. **Payment hardening not deployed** — two migrations, four Edge Functions, then the web app, in the order given in section 6.
2. **Awaiting JIO DLT / MSG91 approved template list from operator** — do not invent DLT TE ids. Env slots are ready (`MSG91_TEMPLATE_*`, `MSG91_DLT_TE_ID`, `MSG91_SENDER_ID`).
3. **No live proof yet** — one real payment and one real refund must be followed from checkout to receipt, and `fn_payment_capture_health` must come back empty (section 6).
4. **`EASEBUZZ_ENV` must stay `prod` on the production project** (`umznrrdqduynifpatslb`). Any other value, or none, sends payers to the Easebuzz **test** gateway and rejects the webhooks of live payments. Re-check it after every change to the Edge secrets. A local secrets file with `EASEBUZZ_ENV=test` must never be uploaded in bulk (see "Edge secrets").
5. **`APP_URL` on Vercel** — set it to `https://www.hostylia.com`, so invite and password links always use the public address.
6. **No in-repo JS/TS E2E runner**; this pass is browser + code inspection. Seeded `__DEV__` / `DEV_TEST_LOGIN_*` accounts must stay off in production.
7. **Legal counsel** review of `/privacy`, `/terms`, `/account-deletion`.
8. Historic MEMORY defects (dashboard KPI stubs, scheduled notices, invoice catch-up, etc.) — treat as product debt, not “secrets missing.”

---

## 1. Reproduction (another machine)

- [x] `.env` is gitignored (`.gitignore`: `.env`, `.env.*`, `!.env.example`)
- [x] `.env.example` lists **names only** (empty values), split into browser, web server and Edge Function names
- [x] Copy `.env.example` → `.env`; fill from password manager / Supabase Dashboard (never commit `.env`)
- [x] Install: `bun install` then `bun run dev` (Vite / TanStack Start)
- [x] Required **client** names: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`
- [x] Required **server** names: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY` (never `VITE_` for service role)
- [ ] *Owner: Vercel project env names match `.env.example` (no secret values in git)*
- [ ] *Owner: `bun run build` on a clean clone with production env*

### Edge secrets (Dashboard or CLI with Owner role)

Do **not** put values in this file.

**Do not run `supabase secrets set --env-file …` against production.** It uploads every line of the local file, including `EASEBUZZ_ENV`, and a local `test` value there switches live checkout to the test gateway. Set one name at a time instead (same command in PowerShell and Bash):

```bash
supabase secrets set NAME=value --project-ref umznrrdqduynifpatslb
```

Or use **Dashboard → Project Settings → Edge Functions → Secrets**. After any change, check that `EASEBUZZ_ENV` is still `prod`. `supabase secrets list` shows only digests, so compare it with the SHA-256 of the word `prod`, or set `EASEBUZZ_ENV=prod` again.

SMS functions (the hook secret must be in the shell when they are deployed; copy the existing value from Dashboard → Authentication → Hooks and do not generate a new one for production unless you change both sides):

```powershell
cd D:\Projects\Hostylia\hostylia-residence-hub
$env:SEND_SMS_HOOK_SECRET = "<value from Dashboard>"
supabase functions deploy send-sms-hook send-notification --project-ref umznrrdqduynifpatslb
```

Payment functions: see the deployment order in section 6.

Names to set on Edge: `MSG91_AUTH_KEY`, `MSG91_SENDER_ID`, `MSG91_TEMPLATE_*` (when operator pastes Flow ids), `MSG91_DLT_TE_ID`, `EASEBUZZ_ENV`, `EASEBUZZ_PRODUCTION_KEY`, `EASEBUZZ_PROD_SALT_KEY` (plus `EASEBUZZ_TEST_KEY` and `EASEBUZZ_TEST_SALT_KEY` for a test environment), optional `EASEBUZZ_RETURN_URL`, `INTERNAL_FUNCTION_SECRET` (the same value must be in Supabase Vault for the cron jobs), `SEND_SMS_HOOK_SECRET` (must match `supabase/config.toml` `[auth.hook.send_sms]`). The full list is in `.env.example`.

#### Troubleshooting CLI errors

| Error | Cause | Fix |
|-------|--------|-----|
| `Your account does not have the necessary privileges` on `secrets set` | Logged-in Supabase user is **not** Owner/Developer on project `hostylia-db` (`umznrrdqduynifpatslb`). `supabase projects list` must show that project. | `supabase login` with the Hostylia org account, or get invited in org `clkkmzxdrptlwpiqvoxq`. Or set secrets in **Dashboard → Project Settings → Edge Functions → Secrets**. |
| `SEND_SMS_HOOK_SECRET` unset / `auth.hook.send_sms.secrets must be formatted as v1,whsec_…` on `functions deploy` | Hook secret missing from shell or `supabase/functions/.env` before deploy. | Run `.\scripts\generate-sms-hook-secret.ps1 -WriteFunctionsEnv` or copy existing hook secret from Dashboard → Authentication → Hooks. Set `$env:SEND_SMS_HOOK_SECRET` in the same PowerShell session before deploy. |

Never: `VITE_MSG91_*`, an Easebuzz key or salt in Vite or in the mobile app, MSG91 key in mobile `app.json`.

---

## 2. Identity, HTTPS, URLs

- [x] Public marketing + app on HTTPS (Vercel + intended `hostylia.com`)
- [x] No `http://` cleartext as production Site URL
- [x] Sitemap `BASE_URL` is `https://hostylia.com`
- [x] Custom domain is the Auth Site URL in `supabase/config.toml` (`https://www.hostylia.com`)
- [ ] *Owner: the Supabase Dashboard shows the same Site URL*
- [ ] *Owner: `APP_URL=https://www.hostylia.com` is set in Vercel*
- [x] Localhost kept only in `additional_redirect_urls` for `bun run dev`

---

## 3. Privacy, terms, account deletion

- [x] `/privacy` (`src/routes/privacy.tsx`)
- [x] `/terms` (`src/routes/terms.tsx`)
- [x] `/account-deletion` (`src/routes/account-deletion.tsx`) + footer + sitemap
- [x] Subprocessors named (payment gateway, MSG91) on deletion/privacy copy
- [ ] *Counsel review*
- [x] Production `https://www.hostylia.com/account-deletion` live (browser this pass). Local `/privacy` `/terms` `/account-deletion` all render. Vercel `…vercel.app/privacy` also live.

---

## 4. Auth (phone OTP + email)

- [x] Login supports phone + email (`/login?mode=phone|email`)
- [x] Phone OTP send is rate-limited (`check_rate_limit`, 5 / 10 min) via server fn `sendPhoneOtp`
- [x] `anon` **has** `EXECUTE` on `check_rate_limit` (verified live SQL — 2026-07 MEMORY “OTP dead” grant is fixed)
- [x] Auth SMS hook URI points at `send-sms-hook` (`supabase/config.toml`)
- [x] MSG91 auth key is server/Edge only (no `VITE_` prefix)
- [x] Dev Parent OTP bypass requires `NODE_ENV !== production` **and** `DEV_TEST_LOGIN_ENABLED=true`
- [ ] *Supabase Dashboard: Phone provider enabled once DLT OTP template is approved*
- [ ] *Production OTP SMS received on a real SIM (do not spam MSG91 from CI)*
- [ ] *Rotate/disable any `*.hostylia.local` / `DEV_TEST_*` users before public launch*

---

## 5. MSG91 / DLT — template inventory

**Awaiting JIO DLT / MSG91 approved template list from operator.**

Do not invent DLT template IDs. After approval, set Edge/env (names only here):

| SMS type | App `templateKey` | Env override | Vars (Flow `##var##`) | Status |
| --- | --- | --- | --- | --- |
| Auth login / signup OTP | Auth hook (`auth_login_otp`) | `MSG91_TEMPLATE_AUTH_LOGIN_OTP` or `MSG91_TEMPLATE_ID` | `otp`, `minutes` | Waiting operator list |
| Gate pass approved | `gate_pass_approved` | `MSG91_TEMPLATE_GATE_PASS_APPROVED` | `name`, `pass_id`, `return_by` | Waiting |
| Late entry | `late_entry` | `MSG91_TEMPLATE_LATE_ENTRY` | `name`, `property`, `time` | Waiting |
| Fee / overdue | `pay_overdue`, `fee_reminder_student`, `fee_reminder_parent` | `MSG91_TEMPLATE_PAY_OVERDUE` | `name`, `invoice`, `amount`, `due_date` | Waiting |
| Admission approved | `admission_approved` | `MSG91_TEMPLATE_ADMISSION_APPROVED` | `name`, `admission_id`, `hostel` | Waiting |
| Staff access revoked | `staff_access_revoked` | `MSG91_TEMPLATE_STAFF_ACCESS_REVOKED` | `name`, `property` | Waiting |
| Subscription expiry | `sub_expiry`, `subscription_expiry` | `MSG91_TEMPLATE_SUB_EXPIRY` | `name`, `plan`, `expiry_date` | Waiting |
| Notice broadcast | `notice_broadcast` | `MSG91_TEMPLATE_NOTICE_BROADCAST` | (env-only mapping) | Waiting — no registry fallback |
| Gate event | `gate_event` | `MSG91_TEMPLATE_GATE_EVENT` | env-only | Waiting |
| Visitor gate | `visitor_gate` | `MSG91_TEMPLATE_VISITOR_GATE` | env-only | Waiting |
| Payment receipt SMS | `payment_receipt` | `MSG91_TEMPLATE_PAYMENT_RECEIPT` | env-only | Waiting |
| Staff invite | `staff_invite` | `MSG91_TEMPLATE_STAFF_INVITE` | env-only (email is primary today) | Waiting |
| Support session start/end | `support_session_started`, `support_session_ended` | `MSG91_TEMPLATE_SUPPORT_SESSION_*` | env-only | Waiting |

Also set `MSG91_SENDER_ID` (DLT header) and `MSG91_DLT_TE_ID` (principal entity — dashboard + env; Flow API uses Flow id).

Code still has **older MSG91 Flow id fallbacks** in `supabase/functions/_shared/msg91.ts`. Treat them as unconfirmed until the operator list matches. Env overrides win.

- [x] Inventory complete (this table)
- [x] Env-configurable mapping (no new code hunt)
- [ ] *Operator pastes approved Flow / DLT ids into Edge secrets*
- [ ] *One successful OTP on a real handset after DLT approval*

---

## 6. Easebuzz (live)

A payment counts as paid only when the server has recorded it: from the hash-checked webhook, or from Easebuzz's own status API (`easebuzz-reconcile`). The browser or app returning from checkout proves nothing.

- [x] The merchant key and salt are Edge secrets only; checkout gets what it needs from `easebuzz-create-order`
- [x] The webhook checks the reverse hash and the merchant key, and `webhook_events` makes a repeat harmless
- [x] Live Transaction and Refund webhooks saved in the Easebuzz dashboard as `https://www.hostylia.com/api/easebuzz/webhook` (owner, 2026-12-17)
- [x] `EASEBUZZ_ENV=prod` on the production Supabase project (2026-12-17; re-check after any secrets change)
- [x] Old `razorpay-*` functions and `RAZORPAY_*` secrets deleted (2026-12-17)
- [x] Refunds: maker-checker, then `easebuzz-refund` for online payments; "Record payout" for cash, cheque and bank payments
- [ ] *Deploy the 2026-12-26 hardening in this order:*
  1. *migrations `20261226090000_easebuzz_reconcile.sql`, then `20261226090100_refund_processing_permission.sql`*
  2. *`supabase functions deploy easebuzz-create-order easebuzz-webhook easebuzz-refund easebuzz-reconcile --project-ref umznrrdqduynifpatslb`*
  3. *the web app, then the mobile build*
- [ ] *`INTERNAL_FUNCTION_SECRET` has the same value in the Edge secrets and in Supabase Vault (the reconcile job runs every 5 minutes and needs it)*
- [ ] *One small live payment: invoice paid, receipt available, notification received*
- [ ] *One live refund of that payment: status reaches Completed, invoice corrected, money back on the payer's account*
- [ ] *`select * from fn_payment_capture_health(7);` (SQL editor) returns no rows*
- [ ] *One payment started and left unpaid: the invoice stays open and can be paid again*

Test checkouts belong on a **separate staging Supabase project** with `EASEBUZZ_ENV=test` and the test key and salt. Never switch the production project to `test`, not even briefly.

---

## 7. Security / RLS / rate limits

- [x] RLS remains the authorization boundary; route guards are UX-only
- [x] Service role not in `VITE_` / mobile public env
- [x] OTP rate limit RPC granted to `anon` + `authenticated` (live)
- [x] No secrets in `.env.example` or this checklist
- [ ] *Load test / RLS pair suite still incomplete per MEMORY*

---

## 8. Production placeholders / mocks

- [x] Student/admin payments go through Edge, not a fake paid flag
- [ ] *Some admin KPI / attendance report stubs remain (MEMORY) — not secret-related but not “all production paths are live data”*

---

## 9. Mobile alignment (same backend)

- [x] MSG91 key **not** in mobile `app.json` / `EXPO_PUBLIC_`
- [x] The mobile app needs no payment key; the Easebuzz key and salt stay on Edge
- [x] OTP still `send-sms-hook`

---

## 10. E2E (this workspace)

See MEMORY changelog for the dated pass. Summary:

- [x] Public legal routes exist in repo
- [x] Login UI (phone + email) exercised if the local/prod server was reachable
- [ ] *Authenticated student/admin/payment capture* — no production credentials in docs; login blocked without operator accounts + working OTP
- [x] SMS: no MSG91 blast; send path inspected
