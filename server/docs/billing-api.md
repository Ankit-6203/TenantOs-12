# TenantOS — Billing & Usage Aggregation Backend Documentation (Week 4 Phase 3)

## 1. Scope & Ownership Boundaries

Week 4 Phase 3 implements tenant-scoped `api_requests` usage aggregation APIs and Stripe Billing Checkout/Portal session APIs under `/api/billing`, strictly preserving repository ownership boundaries:

- **Member 2 files untouched:** [tenantConnectionManager.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/config/tenantConnectionManager.js), [TenantUsage.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/models/TenantUsage.js), [billingModels.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/utils/billingModels.js), [billing.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/constants/billing.js).
- **Member 4 files untouched:** [token.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/utils/token.js) and authentication flows; no webhook or cron sync files were introduced or modified without team coordination.
- **No duplicate `TenantBilling` Mongoose schema:** [tenantBillingStore.service.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/services/tenantBillingStore.service.js) validates `tenantos_master`, delegates to `billingModels.getTenantBillingModel(connection)` when Member 2 provides it, or queries `connection.collection("tenant_billing")` after verifying the unique `{ tenantId: 1 }` index when inspectable.
- **Single centralized Stripe integration:** [stripe.service.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/services/stripe.service.js) uses Node built-in `fetch` with a pinned `Stripe-Version` header (`2024-12-18.acacia`), timeouts, and `Idempotency-Key` headers. (See §6 for Member 4 SDK & webhook coordination.)

---

## 2. Mounted Endpoints (`/api/billing`)

Mounted in [routes/index.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/routes/index.js) via [billingRoutes.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/routes/billingRoutes.js). Every route enforces:

`tenantResolver -> authMiddleware -> tenantDatabase -> requirePermission(...) -> controller`

All `/api/billing/*` endpoints are intentionally excluded from `trackBillableUsage` and never increment `TenantUsage` `api_requests`. Unknown query parameters on `/usage` and `/subscription` are rejected with `400 BILLING_VALIDATION_ERROR`.

| Method | Path | Permission | Feature Gate | Controller |
|---|---|---|---|---|
| `GET` | `/api/billing/usage` | `billing.view` | `metered_billing` | `getUsage` |
| `GET` | `/api/billing/usage/history` | `billing.view` | `metered_billing` | `getUsageHistory` |
| `GET` | `/api/billing/subscription` | `billing.view` | `metered_billing` | `getSubscription` |
| `POST` | `/api/billing/checkout-session` | `billing.manage` | `metered_billing` | `createCheckoutSession` |
| `POST` | `/api/billing/portal-session` | `billing.manage` | `metered_billing` | `createPortalSession` |

---

## 3. Usage Aggregation, Calendar Cycles & Status Semantics

Implemented in [billingUsage.service.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/services/billingUsage.service.js):

1. **Previous Billing Period Calculation:**
   - Explicit interval metadata (`billingInterval`, `billingIntervalCount`, `billingCycleAnchorDay`) takes precedence when present.
   - Otherwise, monthly/multi-month boundaries (`Dec 1 -> Jan 1`, `Jan 31 -> Feb 28`, leap-year `Feb 29 -> Mar 29`) are inferred and stepped via UTC calendar-clamped month arithmetic (`addUtcMonthsClamped`), never by blindly subtracting current-period milliseconds.
   - Fixed non-monthly spans (e.g., 7-day windows) use exact duration; missing or invalid `tenant_billing` bounds fall back cleanly to UTC calendar months (`periodSource: "provisional_utc_month_fallback"`, `isProvisionalPeriod: true`).
2. **Daily UTC Bucket Alignment Policy:**
   - `TenantUsage` stores whole UTC daily windows `[00:00:00.000Z, next 00:00:00.000Z)`.
   - UTC-midnight boundaries set `isUtcMidnightAligned: true`, `isApproximate: false`, `requiresFinerGrainedTracking: false`, `bucketAlignment: "exact_utc_midnight"`.
   - Sub-day timestamps (e.g. `14:30:00.000Z`) are **never** silently rounded; periods are marked `isUtcMidnightAligned: false`, `isApproximate: true`, `requiresFinerGrainedTracking: true`, `bucketAlignment: "subday_unaligned_daily_buckets"` with an explicit alignment note.
3. **Sync Status Breakdown (`pending`, `processing`, `synced`, `failed`):**
   - `GET /api/billing/usage` returns both total persisted `quantity` and `bySyncStatus: { pending, processing, synced, failed }`, leaving `failed` exclusion/inclusion policy explicitly open for Member 2 & Member 4 sign-off (`usageStatusPolicy: "includes_all_valid_persisted_batches_pending_failed_sync_confirmation"`).
4. **History `dayCount` Accuracy:**
   - `GET /api/billing/usage/history` returns `dayCount: days.length` and `requestedDayCount` so `includeZeroDays=false` matches the returned `days` array length cleanly.

---

## 4. Stripe Lifecycle, Concurrency & Redirect Security

1. **Deterministic Cross-Instance Customer Creation:**
   - [billing.service.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/services/billing.service.js) uses deterministic `Idempotency-Key: tenantos_customer_<tenantId>` and omits the initiating admin's personal `user.email` (only passing canonical `tenant.billingEmail` if present).
   - [tenantBillingStore.service.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/services/tenantBillingStore.service.js) validates the live unique `{ tenantId: 1 }` index (`503 BILLING_DATABASE_INDEX_REQUIRED` if missing), handles MongoDB `E11000` races by re-reading the persisted record, and never overwrites an existing persisted `stripeCustomerId`.
2. **Subscription-State Checkout Protection:**
   - `active`, `trialing` -> `409 BILLING_SUBSCRIPTION_ALREADY_ACTIVE` (direct to Billing Portal)
   - `past_due`, `unpaid`, `incomplete`, `paused` -> `409 BILLING_SUBSCRIPTION_REQUIRES_PORTAL` (direct to Billing Portal; prevents duplicate concurrent subscriptions)
   - `none`, `canceled`, `incomplete_expired` -> allowed to create new Checkout session reusing existing customer ID
3. **Server Redirect Config (`503` vs `400`):**
   - Invalid or missing `STRIPE_SUCCESS_URL` / `STRIPE_CANCEL_URL` / `STRIPE_PORTAL_RETURN_URL` raises `503 BILLING_INVALID_REDIRECT_URL` (server misconfiguration, never `400`).
   - HTTPS origins in `CLIENT_ORIGIN` preserve `https:` in non-production fallbacks, and production validation restricts `TENANT_BASE_DOMAINS` redirects to HTTPS on the authenticated tenant's origin.

---

## 5. Pending Team Coordination (Member 2, 3, 4)

- **Member 2 (Shyam):** Implement `TenantBilling.js` + `billingModels.getTenantBillingModel`, deploy unique `{ tenantId: 1 }`, `{ stripeCustomerId: 1 }`, and `{ stripeSubscriptionId: 1 }` indexes in live Atlas, and confirm `failed` usage batch reporting policy + optional `billingInterval` / `billingCycleAnchorDay` fields.
- **Member 3:** Confirm [docs/billing-frontend-api-contract.md](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/docs/billing-frontend-api-contract.md) payloads, `409` Portal CTA handling (`BILLING_SUBSCRIPTION_ALREADY_ACTIVE` / `BILLING_SUBSCRIPTION_REQUIRES_PORTAL`), and `/billing` UI integration.
- **Member 4:** Coordinate shared official `stripe` SDK adoption (with pinned API version, automatic retries on `429`/`5xx`, and `stripe.webhooks.constructEvent`), raw-body preservation before `express.json()` in [server.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/server.js) for `POST /api/webhooks/stripe`, webhook updates to `tenant_billing`, and cron usage-meter submission (`pending -> processing -> synced/failed`).

---

## 6. Test Commands & Environment Notes

- **Billing Phase 3 tests:** `cd server; npm run test:billing`
- **Usage Phase 2 tests:** `cd server; npm run test:usage`
- **Complete backend suite:** `cd server; npm test`

> **Verification Boundary:** Automated tests execute in an offline sandbox using mocked Mongoose master/tenant connections and mocked Stripe HTTP transport (`fetchImpl` / stubbed `globalThis.fetch`). Live MongoDB Atlas queries/index verification and live Stripe test-mode API calls were **not** performed.
