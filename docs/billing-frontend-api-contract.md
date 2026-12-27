# TenantOS — Billing & Usage API Contract (Frontend–Backend Coordination)

| Field | Details |
|---|---|
| **Owners** | Member 1 (Backend Billing APIs) & Member 3 (Frontend Billing UI) |
| **Phase** | Week 4, Phase 3 — Usage Aggregation & Billing APIs |
| **Date** | 26 December 2026 |
| **Coordination Status** | **PROVISIONAL — Pending Member 3 Confirmation** ([Dashboard.jsx](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/client/src/pages/Dashboard.jsx) `/billing` is currently a placeholder with no connected frontend billing service yet) |

---

## 1. Shared Requirements & Security Rules

- **Base URL:** `/api/billing` (mounted via [routes/index.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/routes/index.js))
- **Headers:** `Authorization: Bearer <accessToken>` + `X-Tenant-Host` (local dev) or request hostname (production).
- **Feature Gate:** Both `billing.view` and `billing.manage` map to tenant feature flag `metered_billing` in [features.js](file:///c:/Users/kkaay/OneDrive/Desktop/TenantOs-12/server/src/constants/features.js). If `metered_billing` is disabled, all endpoints return `403 FEATURE_DISABLED`.
- **Billable Exclusion:** `/api/billing/*` requests are excluded from `api_requests` metered usage tracking.
- **No Client-Supplied Tenant/Customer Overrides:** Never send `tenantId`, `databaseName`, `customerId`, `stripeCustomerId`, `subscriptionId`, `stripeSubscriptionId`, `priceId`, `stripePriceId`, `successUrl`, `cancelUrl`, `returnUrl`, or `mode`; rejected with `400 BILLING_VALIDATION_ERROR`.

---

## 2. Provisional Endpoints & Payloads

### A. `GET /api/billing/usage` (`billing.view`)
Returns aggregated `api_requests` usage for the current and previous billing cycles. Rejects any unknown query parameters with `400 BILLING_VALIDATION_ERROR`.

**Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Billing usage retrieved successfully",
  "data": {
    "tenantId": "tenant_acme",
    "metric": "api_requests",
    "periodSource": "tenant_billing",
    "periodStrategy": "calendar_month_inferred",
    "isProvisionalPeriod": false,
    "usageStatusPolicy": "includes_all_valid_persisted_batches_pending_failed_sync_confirmation",
    "currentPeriod": {
      "start": "2026-12-01T00:00:00.000Z",
      "end": "2027-01-01T00:00:00.000Z",
      "isUtcMidnightAligned": true,
      "isApproximate": false,
      "requiresFinerGrainedTracking": false,
      "bucketAlignment": "exact_utc_midnight",
      "quantity": 1250,
      "daysWithUsage": 18,
      "bySyncStatus": {
        "pending": 40,
        "processing": 0,
        "synced": 1210,
        "failed": 0
      },
      "lastRecordedAt": "2026-12-18T22:15:00.000Z"
    },
    "previousPeriod": {
      "start": "2026-11-01T00:00:00.000Z",
      "end": "2026-12-01T00:00:00.000Z",
      "isUtcMidnightAligned": true,
      "isApproximate": false,
      "requiresFinerGrainedTracking": false,
      "bucketAlignment": "exact_utc_midnight",
      "quantity": 980,
      "daysWithUsage": 24,
      "bySyncStatus": {
        "pending": 0,
        "processing": 0,
        "synced": 980,
        "failed": 0
      },
      "lastRecordedAt": "2026-11-30T23:59:00.000Z"
    }
  }
}
```
- **Zero-Usage Behavior:** Returns `quantity: 0`, `daysWithUsage: 0`, zeroed `bySyncStatus`, `lastRecordedAt: null` (not `404`).
- **Missing / Invalid `TenantBilling` Period Behavior *(Provisional)*:** When no valid `tenant_billing` period boundaries exist yet, falls back to UTC calendar month boundaries `[UTC 1st 00:00:00.000Z, next month 1st 00:00:00.000Z)` with `periodSource: "provisional_utc_month_fallback"`, `isProvisionalPeriod: true` (and `periodIssue: "incomplete_or_invalid_billing_period"` when malformed/partial dates were present).
- **Non-Midnight Alignment:** If subscription period bounds contain sub-day times (e.g., `14:30:00.000Z`), timestamps are **not** silently rounded; `isUtcMidnightAligned: false`, `isApproximate: true`, `requiresFinerGrainedTracking: true`, `bucketAlignment: "subday_unaligned_daily_buckets"`, and `alignmentPolicy` are returned.

---

### B. `GET /api/billing/usage/history` (`billing.view`)
**Query Parameters:**
- `from` *(optional, defaults to 29 UTC days before `to`)*: `YYYY-MM-DD` (UTC inclusive start date)
- `to` *(optional, defaults to today UTC)*: `YYYY-MM-DD` (UTC inclusive end date; converted internally to exclusive next-day UTC midnight so the final day is always included)
- `includeZeroDays` *(optional, provisional default `"true"`)*: `"true"` | `"false"`
- **Max Range:** `90` days inclusive.

**Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Usage history retrieved successfully",
  "data": {
    "tenantId": "tenant_acme",
    "metric": "api_requests",
    "from": "2026-12-01",
    "to": "2026-12-03",
    "includeZeroDays": true,
    "requestedDayCount": 3,
    "dayCount": 3,
    "totalQuantity": 45,
    "days": [
      {
        "date": "2026-12-01",
        "quantity": 30,
        "syncStatuses": ["synced"],
        "lastRecordedAt": "2026-12-01T23:55:00.000Z"
      },
      {
        "date": "2026-12-02",
        "quantity": 0,
        "syncStatuses": [],
        "lastRecordedAt": null
      },
      {
        "date": "2026-12-03",
        "quantity": 15,
        "syncStatuses": ["pending"],
        "lastRecordedAt": "2026-12-03T18:20:00.000Z"
      }
    ]
  }
}
```
*(When `includeZeroDays=false`, `dayCount` equals `days.length` while `requestedDayCount` retains the inclusive `[from, to]` span.)*

---

### C. `GET /api/billing/subscription` (`billing.view`)
Returns safe subscription status metadata from `tenantos_master.tenant_billing` (raw Stripe secrets/credentials and raw `stripeCustomerId`/`stripeSubscriptionId` omitted). Rejects unknown query parameters with `400 BILLING_VALIDATION_ERROR`.

**Subscribed Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Subscription details retrieved successfully",
  "data": {
    "tenantId": "tenant_acme",
    "hasCustomer": true,
    "hasSubscription": true,
    "subscriptionStatus": "active",
    "planKey": "pro",
    "planName": "Pro",
    "billingPeriodStart": "2026-12-01T00:00:00.000Z",
    "billingPeriodEnd": "2027-01-01T00:00:00.000Z",
    "updatedAt": "2026-12-10T12:00:00.000Z"
  }
}
```

---

### D. `POST /api/billing/checkout-session` (`billing.manage`)
**Request Body:** `{ "plan": "pro" }` (`starter`, `pro`, or `enterprise`).

- **Live states (`active`, `trialing`):** Rejected with `409 BILLING_SUBSCRIPTION_ALREADY_ACTIVE` (UI should route to Customer Portal).
- **Recoverable/paused states (`past_due`, `unpaid`, `incomplete`, `paused`):** Rejected with `409 BILLING_SUBSCRIPTION_REQUIRES_PORTAL` (UI should route to Customer Portal).
- **Terminated states (`none`, `canceled`, `incomplete_expired`):** Allowed (`201 Created`).

**Response (`201 Created`):**
```json
{
  "success": true,
  "message": "Checkout session created successfully",
  "data": {
    "tenantId": "tenant_acme",
    "sessionId": "cs_test_...",
    "url": "https://checkout.stripe.com/c/pay/cs_test_...",
    "mode": "subscription",
    "plan": {
      "key": "pro",
      "name": "Pro",
      "metered": true
    }
  }
}
```

---

### E. `POST /api/billing/portal-session` (`billing.manage`)
**Request Body:** `{}` *(empty JSON object or omitted)*.

**Response (`201 Created`):**
```json
{
  "success": true,
  "message": "Billing portal session created successfully",
  "data": {
    "tenantId": "tenant_acme",
    "sessionId": "bps_test_...",
    "url": "https://billing.stripe.com/p/session/bps_test_..."
  }
}
```

---

## 3. Error Codes & Loading/Empty States for Member 3 UI

All errors use centralized `{ success: false, code, message }`:
- `400 BILLING_INVALID_DATE_RANGE`, `BILLING_INVALID_PLAN`, `BILLING_VALIDATION_ERROR`
- `401 UNAUTHORIZED`, `AUTH_TOKEN_MISSING`, `INVALID_TOKEN`
- `403 FORBIDDEN` (`billing.view`/`billing.manage` missing), `FEATURE_DISABLED` (`metered_billing` off), `TENANT_MISMATCH`, `TENANT_INACTIVE`
- `404 BILLING_CUSTOMER_NOT_FOUND` (portal requested before Stripe customer provisioned)
- `409 BILLING_SUBSCRIPTION_ALREADY_ACTIVE`, `BILLING_SUBSCRIPTION_REQUIRES_PORTAL` (UI should offer Customer Portal button)
- `502` / `503 BILLING_PLAN_NOT_CONFIGURED`, `BILLING_INVALID_REDIRECT_URL`, `BILLING_STRIPE_NOT_CONFIGURED`, `BILLING_STRIPE_TEST_MODE_REQUIRED`, `BILLING_STRIPE_UNAVAILABLE`, `BILLING_DATABASE_INDEX_REQUIRED`

---

## 4. Provisional Decisions Requiring Member 3 & Team Confirmation

1. Confirm `GET /api/billing/usage/history` `includeZeroDays: true` default and `requestedDayCount` / `dayCount` semantics.
2. Confirm UI handling for `isApproximate: true` (`subday_unaligned_daily_buckets`) and `periodSource: "provisional_utc_month_fallback"`.
3. Confirm UI Portal CTA flow for `409 BILLING_SUBSCRIPTION_ALREADY_ACTIVE` and `409 BILLING_SUBSCRIPTION_REQUIRES_PORTAL`.
4. Confirm with Member 2/4 whether `failed` sync usage batches count toward tenant usage totals (`usageStatusPolicy`).
