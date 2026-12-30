# Phase 9 — Usage Sync Integration Audit & Reconciled Architecture Baseline

- **Original Audit Date:** 27 December 2026 (`upstream/main` at `782045f` on `feature/auth-integration`)
- **Reconciled Date:** 30 December 2026 (`feature/tenant-resolution` through PR #83 `056b4ec` & PR #84 `ddf9741`)
- **Scope:** Existing billing models, Stripe SDK integration, usage tracking, transactional sync persistence, and remaining Member 4 orchestrator/webhook work

---

## 1. Objective

Document the reconciled Week 4 Stripe Billing and usage-synchronization architecture so all four members build against the exact exported contracts and finalized team decisions without duplicating models, database stores, or Stripe SDK clients.

---

## 2. Current Implementation Status

| Area | Current Implementation | Status |
|---|---|---|
| Billing models | [TenantBilling.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/models/TenantBilling.js), [TenantUsage.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/models/TenantUsage.js), [UsageSyncLog.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/models/UsageSyncLog.js) | Implemented (Member 2) |
| Master DB model access | [billingModels.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/utils/billingModels.js) validates active `tenantos_master` connection | Implemented (Member 2) |
| Usage recording | `recordApiUsage()` in [usageTracking.service.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/services/usageTracking.service.js) + `trackBillableUsage` middleware | Implemented (Member 1) |
| Usage aggregation | `getCurrentAndPreviousUsage()` & `getUsageHistory()` in [billingUsage.service.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/services/billingUsage.service.js) | Implemented (Member 1) |
| Tenant billing store | `findTenantBillingByTenantId()` & `ensureTenantStripeCustomer()` in [tenantBillingStore.service.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/services/tenantBillingStore.service.js) | Implemented (Member 1) |
| Stripe SDK client & meter events | `createStripeClient()` (`stripe@23.4.0`, API `2024-12-18.acacia`), `submitUsageMeterEvent()`, `retrieveSubscription()`, `verifyStripeWebhookEvent()` in [stripe.service.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/services/stripe.service.js) | Implemented (Member 1 / PR #84) |
| Atomic claim, finalization & lease recovery | `getEligibleUsageRecords()`, `claimUsageRecord()`, `markUsageSynced()`, `markUsageFailed()`, `recoverExpiredClaims()` in [usageSyncStore.service.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/services/usageSyncStore.service.js) | Implemented (Member 2 / PR #83) |
| Usage sync worker & scheduler | `createUsageSyncWorker()`, `reconcileVerifiedAcceptedUsage()`, opt-in scheduler startup (`BILLING_USAGE_SYNC_ENABLED=false`), and graceful shutdown drain in [usageSyncWorker.service.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/services/usageSyncWorker.service.js), [server.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/server.js), and [gracefulShutdown.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/utils/gracefulShutdown.js) | Implemented |
| Stripe webhook route, controller & persistence | Raw-body `POST /api/webhooks/stripe` in [stripeWebhookRoutes.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/routes/stripeWebhookRoutes.js), [stripeWebhookController.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/controllers/stripeWebhookController.js), [StripeWebhookEvent.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/models/StripeWebhookEvent.js), and [webhookStore.service.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/services/webhookStore.service.js) | Implemented |
| Accepted-usage reconciliation helper | `reconcileAcceptedUsage()` in [usageReconciliation.service.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/services/usageReconciliation.service.js) bridged via `reconcileVerifiedAcceptedUsage()` | Implemented |

---

## 3. Database & Schema Contracts (`tenantos_master`)

1. **Master Database Guard:** [billingModels.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/utils/billingModels.js) enforces `readyState === 1` and `connection.name === "tenantos_master"` for `TenantUsage`, `TenantBilling`, and `UsageSyncLog`.
2. **[TenantUsage.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/models/TenantUsage.js):** Stores daily UTC windows `[periodStart, periodEnd)`, `syncStatus` (`pending`, `processing`, `synced`, `failed`), `attemptCount`, `idempotencyKey` (`1..100` chars matching `^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$`), lease fields (`claimToken`, `workerId`, `leaseExpiresAt`), retry/error metadata (`finalizedAt`, `nextRetryAt`, `failureType`, `lastErrorCode`), immutable sync snapshot fields (`syncCustomerId`, `syncTimestamp`, `syncMeterEventName`), and `stripeEventId` / `syncedAt`.
3. **[TenantBilling.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/models/TenantBilling.js):** Stores authoritative `stripeCustomerId` (`cus_...`), `stripeSubscriptionId` (`sub_...`), `stripePriceId`, `subscriptionStatus`, and billing-period metadata (`billingPeriodStart`, `billingPeriodEnd`, `billingInterval`, `billingIntervalCount`, `billingCycleAnchorDay`).
4. **[UsageSyncLog.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/models/UsageSyncLog.js):** Records immutable per-attempt history (`attemptCount`, `idempotencyKey` matching `^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$`, `claimToken`, `status` `processing | success | failed`, `failureType` `retryable | permanent | uncertain`, `errorCode` / fixed `errorMessage` enums) with unique indexes `(usageRecordId, attemptCount)` and partial unique `(usageRecordId)` where `status: "success"`.

---

## 4. Finalized Team Decisions & Service Contracts

### 4.1 Agreed Runtime & Stripe Semantics

- **Stripe SDK & API version:** `stripe@23.4.0` pinned to `2024-12-18.acacia`.
- **Meter event name:** `tenantos_api_requests`, configured via `STRIPE_METER_EVENT_NAME=tenantos_api_requests` (documented in [server/.env.example](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/.env.example); `getStripeMeterEventName()` throws `503 BILLING_METER_NOT_CONFIGURED` if unset).
- **Meter event timestamp:** `periodEnd` minus one second (`new Date(usage.periodEnd.getTime() - 1000)`), computed on claim in `usageSyncStore.service.js` and normalized to UTC Unix integer seconds in `submitUsageMeterEvent()`.
- **Stable identifier:** `generateIdempotencyKey(usageRecordId)` produces `usage_<24-hex-id>_v1` (33 chars), preserved identically on `TenantUsage.idempotencyKey`, `UsageSyncLog.idempotencyKey`, Stripe `identifier`, and HTTP `Idempotency-Key` across retries.
- **Trusted customer mapping:** `claimUsageRecord()` resolves `stripeCustomerId` strictly from persisted `TenantBilling` (requiring `active` or `trialing` subscription status) and locks it onto `TenantUsage.syncCustomerId`.

### 4.2 Stripe Service ([stripe.service.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/services/stripe.service.js))

- `createStripeClient(options)`: Returns `{ createCustomer, createCheckoutSession, createBillingPortalSession, retrieveSubscription, submitUsageMeterEvent }`.
- `submitUsageMeterEvent({ customerId, quantity, timestamp, identifier }, options)`:
  - Validates inputs and `STRIPE_METER_EVENT_NAME`, calls `sdk.billing.meterEvents.create(...)` with `idempotencyKey: validated.identifier`, and returns `{ submitted: true, identifier, eventName, customerId, quantity, timestamp, created }`. Performs no DB writes.
  - Classifies errors into sanitized metadata (`failureType`, `syncErrorCode`, `syncErrorMessage`, `retryable`, `preserveIdentifier: true`):
    - `429` (`RATE_LIMIT`): `failureType: "retryable"` — eligible for scheduled backoff with the same `identifier`.
    - `StripeConnectionError` (`NETWORK_ERROR`), timeouts, and Stripe `5xx` (`UNKNOWN_OUTCOME`): `failureType: "uncertain"` — must **not** be automatically resubmitted without reconciliation.
    - Config/auth/400/404/idempotency mismatch (`INVALID_CONFIGURATION`, `PROVIDER_ERROR`): `failureType: "permanent"` — must **not** be blindly retried.
- `retrieveSubscription({ subscriptionId }, options)`:
  - Validates `sub_...`, calls `sdk.subscriptions.retrieve(...)`, and returns the Stripe subscription object preserving lifecycle fields (`status`, `current_period_start`, `current_period_end`, `billing_cycle_anchor`, cancellation/trial timestamps, `metadata`, `items`).
- `verifyStripeWebhookEvent(rawBody, signature, options)`:
  - Verifies raw `Buffer` body and `stripe-signature` against `STRIPE_WEBHOOK_SECRET` using `Stripe.webhooks.constructEvent(...)`. Performs no DB writes.

### 4.3 Transactional Usage Sync Store ([usageSyncStore.service.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/services/usageSyncStore.service.js))

- `LEASE_DURATION_MS` (`300000` ms / 5 minutes; valid range `60000..900000`), `MAX_ATTEMPTS` (`5`).
- `generateIdempotencyKey(usageRecordId)` -> ``usage_${id.toLowerCase()}_v1``
- `getEligibleUsageRecords(connection, { limit = 100, now = new Date() } = {})` -> lean array of eligible `TenantUsage` docs (`limit` `1..500`).
- `claimUsageRecord(connection, { usageRecordId, workerId, meterEventName, leaseDurationMs = LEASE_DURATION_MS })` -> `{ claimed: true, claimToken, leaseExpiresAt, attemptCount, idempotencyKey, usage, payload: { customerId, quantity, timestamp, identifier }, meterEventName }` or `{ claimed: false, reason: "NOT_ELIGIBLE" | "BILLING_NOT_READY" | "ATTEMPTS_EXHAUSTED" }`.
- `markUsageSynced(connection, { usageRecordId, claimToken, stripeEventId })` -> `{ updated: true, syncStatus: "synced", attemptCount, idempotencyKey, nextRetryAt: null, reconciliationRequired: false }` or `{ updated: false, reason: "STALE_OR_INVALID_CLAIM" }`.
- `markUsageFailed(connection, { usageRecordId, claimToken, failureType, errorCode })` -> `{ updated: true, syncStatus: "failed", attemptCount, idempotencyKey, nextRetryAt, reconciliationRequired }` (`nextRetryAt` uses `60000 * 2^(attemptCount - 1)` ms only for `retryable` with `attemptCount < 5`; `null` for `uncertain` and `permanent`; `reconciliationRequired: true` for `uncertain`), or `{ updated: false, reason: "STALE_OR_INVALID_CLAIM" }`.
- `recoverExpiredClaims(connection, { limit = 100, usageRecordId } = {})` -> `{ inspected, recovered, reconciliationRequired }` marking expired `processing` leases as `failureType: "uncertain"`, `errorCode: "LEASE_EXPIRED"`.

> See [week-4-worker-webhook-integration.md](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/docs/week-4-worker-webhook-integration.md) and [server/docs/billing-api.md](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/docs/billing-api.md) for the integrated worker, reconciliation, and webhook lifecycle contracts.

---

## 5. Remaining Integration & Operational Prerequisites

### 1. Atlas Index Deployment & Live Integration Verification

- Deploy billing and webhook indexes in `tenantos_master` via [ensureBillingIndexes.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/scripts/ensureBillingIndexes.js) and [ensureWebhookIndexes.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/scripts/ensureWebhookIndexes.js).
- Execute live MongoDB transactional fixture tests (`usageSyncStore.live.test.js`, `webhookStore.live.test.js`, `usageReconciliation.live.test.js`) with `RUN_LIVE_BILLING_TESTS=1` before enabling `BILLING_USAGE_SYNC_ENABLED=true`.

### 2. Operator Reconciliation & Live Stripe Webhook Verification

- Confirm operational workflow for manually/independently verifying `uncertain` usage outcomes before invoking `reconcileVerifiedAcceptedUsage()`.
- Verify live Stripe test-mode webhook delivery against `POST /api/webhooks/stripe` with `STRIPE_WEBHOOK_SECRET` and `STRIPE_METER_EVENT_NAME=tenantos_api_requests`.

---

## 6. Verification & Test Commands

- **Usage sync worker tests (mocked):**
  `cd server; npm run test:usage-sync-worker`
- **Stripe webhook controller & raw-body route tests (mocked):**
  `cd server; npm run test:webhook-controller`
- **Stripe SDK, meter events, subscription retrieval & webhook signature verification (mocked):**
  `cd server; npm run test:stripe`
- **Billing aggregation, store & route integration (mocked):**
  `cd server; npm run test:billing`
- **Usage tracking Phase 2 tests (mocked):**
  `cd server; npm run test:usage`
- **Billing Mongoose schema validation (`TenantUsage`, `TenantBilling`, `UsageSyncLog`):**
  `cd server; node --test src/tests/billing/database/billingSchemas.test.js src/tests/billing/database/tenantUsage.test.js`
- **Live transactional usage-sync lifecycle test (MongoDB Atlas replica set required):**
  - Requires `RUN_LIVE_BILLING_TESTS=1` and valid `MASTER_DATABASE_URI` pointing to `tenantos_master` (skipped automatically otherwise; performs no live Stripe API calls):
  - PowerShell: `cd server; $env:RUN_LIVE_BILLING_TESTS="1"; node --test src/tests/billing/database/usageSyncStore.live.test.js`
  - Bash: `cd server && RUN_LIVE_BILLING_TESTS=1 node --test src/tests/billing/database/usageSyncStore.live.test.js`
- **Complete backend test suite:**
  `cd server; npm test`

> **Audit Boundary:** Mocked unit/route/schema suites do **not** validate live MongoDB Atlas transactions or live Stripe API calls. Only report live database synchronization tests as passed when `RUN_LIVE_BILLING_TESTS=1` has actually executed against a transaction-capable `tenantos_master` deployment without skipped tests.
