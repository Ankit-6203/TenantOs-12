# Phase 9 — Usage Sync Integration Audit

**Date:** 27 December 2026
**Branch:** `feature/auth-integration`
**Scope:** Existing billing, usage tracking, Stripe integration and usage-sync readiness
**Audit target:** `upstream/main` at `782045f`

## 1. Objective

Review the existing billing and usage infrastructure before implementing
the Week 4 usage-sync orchestrator.

The goal is to reuse the existing master-database models and services,
coordinate integration contracts with the billing and database owners,
and avoid duplicate implementations.

This document records the inspected implementation and identifies work
that still requires implementation or confirmation.

## 2. Existing implementation verified

| Area | Existing implementation | Audit result |
|---|---|---|
| Billing models | TenantBilling, TenantUsage and UsageSyncLog | Present |
| Master DB model access | billingModels.js validates active master connection and database name | Present |
| Usage recording | usageTracking.service.js exposes recordApiUsage() | Present |
| Usage aggregation | billingUsage.service.js exposes current/previous usage and history functions | Present |
| Tenant billing storage | tenantBillingStore.service.js supports tenant billing lookup and Stripe customer mapping | Present |
| Stripe client | stripe.service.js supports customer, Checkout Session and Billing Portal operations | Present |
| Usage sync history | UsageSyncLog schema stores attempts, idempotency key, claim token and failure classification | Present |
| Usage sync worker | No dedicated worker/orchestrator file found in inspected upstream tree | Not found |
| Usage sync scheduler | No dedicated cron/scheduler implementation found in inspected upstream tree | Not found |
| Stripe meter-event method | No meter-event submission method found in inspected stripe.service.js | Not found |

## 3. Database and model observations

### 3.1 Master database

The billing model accessor in `utils/billingModels.js`:

- Requires an active database connection.
- Requires the connection name to match `tenantos_master`.
- Reuses already registered models where available.
- Exposes TenantUsage, TenantBilling and UsageSyncLog model accessors.

The inspected architecture therefore places these billing and usage records
in the central master database.

### 3.2 TenantUsage

The inspected schema includes:

- Tenant identifier and usage metric.
- Positive integer quantity.
- Daily UTC period boundaries.
- Sync status: pending, processing, synced or failed.
- Synced timestamp and optional Stripe event ID.
- A unique daily tenant/metric/period index.
- Queue and Stripe-event-related indexes.

### 3.3 UsageSyncLog

The inspected schema includes:

- Tenant and usage-record references.
- Metric, quantity and daily period.
- Processing, success and failed statuses.
- Attempt count.
- Idempotency key.
- Claim token.
- Optional Stripe event ID.
- Retryable, permanent and uncertain failure classifications.
- Error codes including NETWORK_ERROR, RATE_LIMIT, PROVIDER_ERROR,
  INVALID_CONFIGURATION, DATABASE_ERROR, LEASE_EXPIRED and UNKNOWN_OUTCOME.

The schema contains claim-related fields, but the audit did not find
corresponding atomic claim/finalization helper implementations.

## 4. Existing service observations

### 4.1 Usage tracking

`usageTracking.service.js` exposes `recordApiUsage()`.

The implementation persists usage records in the central master
TenantUsage collection and includes bounded handling for concurrent
usage-record writes.

This write-recovery behavior should not be treated as Stripe delivery
retry logic. Stripe synchronization requires a separate orchestration
and recovery lifecycle.

### 4.2 Usage aggregation

`billingUsage.service.js` exposes:

- `getCurrentAndPreviousUsage()`
- `getUsageHistory()`

The inspected service scopes aggregation using tenant identity and
reports pending, processing, synced and failed usage quantities.

It also contains UTC period-alignment logic for billing-period reporting.

### 4.3 Tenant billing store

`tenantBillingStore.service.js` exposes:

- `findTenantBillingByTenantId()`
- `ensureTenantStripeCustomer()`

The customer mapping implementation checks existing records and handles
duplicate-key races by rereading the persisted record.

### 4.4 Stripe service

The inspected `stripe.service.js` exposes:

- `createCustomer()`
- `createCheckoutSession()`
- `createBillingPortalSession()`

The shared Stripe request layer supports idempotency keys.

No usage meter-event submission method was found in the inspected service.
Member 1 has separately confirmed that meter-event submission remains
unimplemented.

## 5. Integration gaps

The following work remains before a complete usage-sync pipeline exists.

### Gap 1 — Stripe meter-event submission

**Owner:** Member 1

Implement the meter-event submission method in the existing Stripe service.
Do not create a duplicate Stripe client.

The proposed method contract is:

`submitUsageMeterEvent({ customerId, quantity, timestamp, identifier })`

The final Stripe meter event name, identifier semantics, timestamp format,
and idempotency strategy must be confirmed with the billing owner.

### Gap 2 — Atomic usage claiming and finalization

**Owner:** Member 2

The schema has claim-related fields, but the inspected upstream source did
not expose the proposed atomic helper implementations.

The following proposed contracts require confirmation and implementation:

- `getEligibleUsageRecords(connection, options)`
- `claimUsageRecord(connection, options)`
- `markUsageSynced(connection, options)`
- `markUsageFailed(connection, options)`

The implementation must define atomic claim ownership, claim-token
validation, finalization behavior and safe handling of concurrent workers.

### Gap 3 — Retry and expired-lease recovery

**Owners:** Member 2 and Member 4

The sync log schema supports failure classifications and attempt history.
The audit did not find a complete retry scheduler or expired-lease recovery
implementation.

The implementation must distinguish retryable, permanent and uncertain
outcomes.

An unknown Stripe outcome must not be blindly resubmitted with a new
idempotency identity. Recovery must preserve the original event identity
and reconcile the outcome safely.

### Gap 4 — Usage sync orchestrator and scheduler

**Owner:** Member 4

No dedicated usage-sync worker or cron implementation was found in the
inspected upstream source tree.

The orchestrator must coordinate:

1. Selecting eligible usage records.
2. Atomically claiming records.
3. Resolving trusted tenant and billing context.
4. Submitting meter events through the shared Stripe service.
5. Finalizing successful or failed attempts.
6. Handling retryable and uncertain outcomes.
7. Recovering expired claims safely.

The scheduler lifecycle must be coordinated with master database startup
and server shutdown. It must not depend on an end-user authentication
session.

## 6. Integration boundaries

- Reuse the existing master database billing models.
- Reuse the existing usage tracking and billing services.
- Reuse the existing Stripe service and its request infrastructure.
- Do not create duplicate billing models or Stripe clients.
- Keep Stripe credentials on the backend.
- Derive tenant identity from trusted server-side context.
- Preserve stable usage identity and idempotency across retries.
- Coordinate final helper signatures with Member 2 before wiring the worker.
- Coordinate the meter-event contract with Member 1 before implementing
  the Stripe submission step.

## 7. Audit limitations

This is a source inspection audit of `upstream/main` at `782045f`.
It is not a claim that the full usage-sync pipeline has been implemented
or runtime-tested.

The audit did not execute the worker lifecycle because a dedicated worker
was not found.

Atomic claim, retry, lease-recovery and meter-event behavior must be
reverified after their implementations are available.

## 8. Next actions

1. Confirm Member 1's final meter-event method contract.
2. Confirm Member 2's atomic claim and finalization helper signatures.
3. Implement the orchestrator using those existing contracts.
4. Add scheduler startup and graceful shutdown handling.
5. Add tests for duplicate claims, retries, uncertain outcomes,
   expired claims and tenant isolation.
6. Run backend tests and integration verification.
7. Record actual test results before marking the phase complete.

## 9. Current conclusion

The upstream branch already contains the foundational billing models,
central usage tracking, usage aggregation, tenant billing storage and
basic Stripe operations.

However, the inspected source does not yet establish a complete usage-sync
pipeline. Meter-event submission, atomic claim/finalization helpers,
retry recovery and the scheduler/orchestrator remain integration work.

This audit provides the implementation baseline for that work without
duplicating the existing billing infrastructure.
