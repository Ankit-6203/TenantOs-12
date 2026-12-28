# TenantOS — Billing & Usage Aggregation Backend Documentation (Week 4 Phase 3 & Meter Events)

## 1. Scope & Ownership Boundaries

- **Member 2 files untouched:** [tenantConnectionManager.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/config/tenantConnectionManager.js), [TenantUsage.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/models/TenantUsage.js), [TenantBilling.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/models/TenantBilling.js), [UsageSyncLog.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/models/UsageSyncLog.js), [billingModels.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/utils/billingModels.js), [billing.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/constants/billing.js).
- **Member 4 files untouched:** [token.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/utils/token.js) and authentication flows. No cron worker, claim recovery scheduler, or Stripe webhook route was introduced by Member 1.
- **Single centralized Stripe SDK integration:** [stripe.service.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/services/stripe.service.js) uses the official `stripe` Node SDK (`23.4.0`), pinned API version (`2024-12-18.acacia`), configured `STRIPE_TIMEOUT_MS` (`10000` default) and bounded `STRIPE_MAX_NETWORK_RETRIES` (`2` default, `0..5`), and non-production `sk_test_`/`rk_test_` key enforcement.

---

## 2. Mounted Endpoints (`/api/billing`)

Mounted in [routes/index.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/routes/index.js) via [billingRoutes.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/routes/billingRoutes.js). Every route enforces:

`tenantResolver -> authMiddleware -> tenantDatabase -> requirePermission(...) -> controller`

All `/api/billing/*` endpoints are intentionally excluded from `trackBillableUsage` and never increment `TenantUsage` `api_requests`.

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

1. **Previous Billing Period Calculation:** Uses explicit interval metadata (`billingInterval`, `billingIntervalCount`, `billingCycleAnchorDay`) when present on `TenantBilling`, otherwise infers monthly cycles via UTC calendar-clamped arithmetic (`addUtcMonthsClamped`) or falls back explicitly to `provisional_utc_month_fallback`.
2. **Daily UTC Bucket Alignment Policy:** UTC-midnight bounds mark `isUtcMidnightAligned: true`, `isApproximate: false`; sub-day timestamps never round silently and mark `isUtcMidnightAligned: false`, `isApproximate: true`, `requiresFinerGrainedTracking: true`.
3. **Sync Status Breakdown:** `GET /api/billing/usage` returns total `quantity` plus `bySyncStatus: { pending, processing, synced, failed }`, keeping `failed` invoicing confirmation open for Member 2 & Member 4.
4. **History `dayCount` Accuracy:** `GET /api/billing/usage/history` returns `dayCount: days.length` and `requestedDayCount` cleanly.

---

## 4. Stripe Meter Event Submission Contract (Member 1 -> Member 4)

Exported from [stripe.service.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/services/stripe.service.js):

- `submitUsageMeterEvent({ customerId, quantity, timestamp, identifier })` (standalone export or `createStripeClient(...).submitUsageMeterEvent(...)`)

### Configuration Variables ([env.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/config/env.js))

| Variable | Required for Meter Events | Behavior / Default |
|---|---|---|
| `STRIPE_SECRET_KEY` | Yes | Must start with `sk_test_` or `rk_test_` outside `production`. Never logged or returned. |
| `STRIPE_METER_EVENT_NAME` | Yes | Configured Stripe Meter `event_name`. **No guessed fallback** — unset throws `503 BILLING_METER_NOT_CONFIGURED` (`INVALID_CONFIGURATION`). |
| `STRIPE_API_VERSION` | Optional | Defaults to `"2024-12-18.acacia"`. |
| `STRIPE_TIMEOUT_MS` | Optional | Integer `1000..60000`, default `10000`. |
| `STRIPE_MAX_NETWORK_RETRIES` | Optional | Integer `0..5`, default `2`. |

### Required Inputs & Semantics

- **`customerId`** *(string, required)*: Verified tenant's `TenantBilling.stripeCustomerId` matching `^cus_[A-Za-z0-9_-]{3,128}$`.
- **`quantity`** *(integer, required)*: Positive safe integer (`TenantUsage.quantity`), serialized as `payload.value = String(quantity)`.
- **`timestamp`** *(Date | ISO-8601 string | positive Unix timestamp, required)*: Normalized to positive Unix seconds (`Math.floor(ms / 1000)`). Never defaults to `new Date()`. **Pending team policy confirmation:** Member 4/billing owner must confirm whether a closed daily `[periodStart, periodEnd)` batch passes `periodStart` (`00:00:00.000Z`), `periodEnd - 1s`, or another timestamp within Stripe's retention & active subscription period window.
- **`identifier`** *(string, required)*: Deterministic caller-supplied identifier (`1..100` chars matching `^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$`), passed both as Stripe meter `identifier` AND HTTP `idempotencyKey`. **Never auto-generated inside `stripe.service.js`.** Member 4 must reuse the exact same `identifier` (for example tied to `UsageSyncLog.idempotencyKey` / `usageRecord._id`) across every retry and uncertain-outcome reconciliation.

### Normalized Success Response

```json
{
  "submitted": true,
  "identifier": "usage_679000000000000000000001_v1",
  "eventName": "<STRIPE_METER_EVENT_NAME>",
  "customerId": "cus_...",
  "quantity": 420,
  "timestamp": 1798329600,
  "created": 1798416005
}
```

### Classified Error Contract (Aligned with [UsageSyncLog.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/models/UsageSyncLog.js))

Every rejected call attaches safe classification metadata (`code`, `statusCode`, `failureType`, `syncErrorCode`, `syncErrorMessage`, `retryable`, `preserveIdentifier: true`) without leaking `STRIPE_SECRET_KEY`:

| Condition | HTTP / App Code | `failureType` | `syncErrorCode` | Retry Guidance |
|---|---|---|---|---|
| Rate limit (`429`) | `429 BILLING_STRIPE_RATE_LIMITED` | `retryable` | `RATE_LIMIT` | Retry later with **same `identifier`**. |
| Connection / DNS drop (`StripeConnectionError`) | `503 BILLING_STRIPE_UNAVAILABLE` | `uncertain` | `NETWORK_ERROR` | Reconcile/retry with **same `identifier`**. |
| Timeout or Stripe `5xx` (`StripeAPIError`) | `504 BILLING_STRIPE_TIMEOUT` / `503 BILLING_STRIPE_UNAVAILABLE` | `uncertain` | `UNKNOWN_OUTCOME` | Never switch `identifier`; retry/reconcile safely. |
| Missing/invalid config or Stripe `401`/`403` | `503 BILLING_STRIPE_NOT_CONFIGURED` / `BILLING_METER_NOT_CONFIGURED` / `BILLING_STRIPE_TEST_MODE_REQUIRED` / `502 BILLING_STRIPE_AUTH_FAILED` | `permanent` | `INVALID_CONFIGURATION` | Fix server config before retrying. |
| Validation or Stripe `400`/`404` / idempotency mismatch | `400 BILLING_VALIDATION_ERROR` / `502 BILLING_STRIPE_REQUEST_FAILED` | `permanent` | `INVALID_CONFIGURATION` / `PROVIDER_ERROR` | Fix payload/customer mapping; do not blindly retry. |

### Stripe Service vs Member 2 Helper Boundary (For Member 4)

- **Member 2 (Database Ownership — Not Yet Implemented in `server/src/`):** Atomic selection, lease claiming, and finalization helpers (`getEligibleUsageRecords`, `claimUsageRecord`, `markUsageSynced`, `markUsageFailed`) against `TenantUsage` and `UsageSyncLog`.
- **Member 1 (Stripe Service Ownership — Implemented Here):** Pure Stripe submission via `submitUsageMeterEvent(...)`.
- **Member 4 Integration Example:**

```javascript
const { submitUsageMeterEvent } = require("../services/stripe.service");

// 1. Member 2 helper atomically claims pending TenantUsage batch & creates UsageSyncLog
// 2. Member 4 resolves TenantBilling.stripeCustomerId via findTenantBillingByTenantId
try {
    const result = await submitUsageMeterEvent({
        customerId: billingRecord.stripeCustomerId,
        quantity: claimedBatch.quantity,
        timestamp: claimedBatch.periodStart, // per confirmed team daily-batch timestamp policy
        identifier: syncLog.idempotencyKey  // deterministic identifier <= 100 chars, preserved across retries
    });
    // 3. Call Member 2 markUsageSynced(..., { stripeEventId: result.identifier })
} catch (err) {
    // 4. Call Member 2 markUsageFailed(..., {
    //      failureType: err.failureType,
    //      errorCode: err.syncErrorCode,
    //      errorMessage: err.syncErrorMessage
    //    }) while preserving syncLog.idempotencyKey for retries
}
```

---

## 5. Test Commands & Environment Notes

- **Stripe SDK & Meter Event unit tests:** `cd server; npm run test:stripe`
- **Billing routes/aggregation/service tests:** `cd server; npm run test:billing`
- **Usage tracking Phase 2 tests:** `cd server; npm run test:usage`
- **Complete backend test suite:** `cd server; npm test`

> **Verification Boundary:** All automated tests use mocked Mongoose connections and mocked Stripe SDK / `fetch` responses. Live Stripe API submissions (`api.stripe.com`) and live MongoDB Atlas calls were **not** executed.
