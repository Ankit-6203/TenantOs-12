const { test } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const { randomUUID } = require("node:crypto");

const connectMasterDatabase =
    require("../../../config/database");

const { getBillingModels } =
    require("../../../utils/billingModels");

const sync =
    require("../../../services/usageSyncStore.service");

test("Live usage synchronization lifecycle", {
    skip: process.env.RUN_LIVE_BILLING_TESTS !== "1"
}, async () => {

    const connection = await connectMasterDatabase();

    const {
        TenantUsage,
        TenantBilling,
        UsageSyncLog
    } = getBillingModels(connection);

    const suffix = randomUUID().replace(/-/g, "");
    const tenantId = `sync_test_${suffix}`;

    const day = 86400000;

    const today = new Date();

    today.setUTCHours(0, 0, 0, 0);

    const periodEnd = today;

    const periodStart = new Date(
        periodEnd.getTime() - day
    );

    let usage;

    const claim = () => sync.claimUsageRecord(
        connection,
        {
            usageRecordId: usage._id,
            workerId: "integration-test-worker",
            meterEventName: "test_api_requests"
        }
    );

    try {
        assert.equal(
            connection.name,
            "tenantos_master"
        );

        await TenantBilling.create({
            tenantId,
            stripeCustomerId: `cus_test_${suffix}`,
            stripeSubscriptionId: `sub_test_${suffix}`,
            stripePriceId: "price_test_sync",
            subscriptionStatus: "active",
            billingPeriodStart: periodStart,
            billingPeriodEnd: new Date(
                periodEnd.getTime() + 30 * day
            )
        });

        usage = await TenantUsage.create({
            tenantId,
            metric: "api_requests",
            quantity: 25,
            periodStart,
            periodEnd,
            syncStatus: "pending"
        });

        console.log("PASS 1: Test fixtures created");

        // Verify stable identifier.

        const identifier =
            sync.generateIdempotencyKey(usage._id);

        assert.match(
            identifier,
            /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/
        );

        assert.equal(identifier.length, 33);

        console.log("PASS 2: Identifier validation");

        // Two workers compete for the same usage record.

        const concurrentClaims = await Promise.all([
            claim(),
            claim()
        ]);

        const successful = concurrentClaims.filter(
            result => result.claimed
        );

        assert.equal(successful.length, 1);

        const first = successful[0];

        assert.equal(first.attemptCount, 1);
        assert.equal(first.idempotencyKey, identifier);
        assert.equal(first.payload.quantity, 25);

        console.log("PASS 3: Concurrent claim protection");

        assert.equal(
            await UsageSyncLog.countDocuments({
                usageRecordId: usage._id
            }),
            1
        );

        console.log("PASS 4: Single attempt log");

        // Incorrect claim token cannot finalize.

        const rejected = await sync.markUsageSynced(
            connection,
            {
                usageRecordId: usage._id,
                claimToken: randomUUID(),
                stripeEventId: identifier
            }
        );

        assert.equal(rejected.updated, false);

        console.log("PASS 5: Claim ownership protection");

        // Simulate a retryable Stripe failure.

        const failed = await sync.markUsageFailed(
            connection,
            {
                usageRecordId: usage._id,
                claimToken: first.claimToken,
                failureType: "retryable",
                errorCode: "RATE_LIMIT"
            }
        );

        assert.equal(failed.updated, true);
        assert.equal(failed.syncStatus, "failed");
        assert.ok(failed.nextRetryAt instanceof Date);

        console.log("PASS 6: Retry scheduling");

        const prematureClaim = await claim();

        assert.equal(prematureClaim.claimed, false);

        console.log("PASS 7: Early retry rejected");

        // Make the synthetic record eligible for retry.

        await TenantUsage.updateOne(
            { _id: usage._id, tenantId },
            {
                $set: {
                    nextRetryAt: new Date(
                        Date.now() - 1000
                    )
                }
            }
        );

        const second = await claim();

        assert.equal(second.claimed, true);
        assert.equal(second.attemptCount, 2);
        assert.equal(second.idempotencyKey, identifier);
        assert.equal(second.payload.quantity, 25);

        assert.notEqual(
            second.claimToken,
            first.claimToken
        );

        assert.deepEqual(
            second.payload,
            first.payload
        );

        console.log("PASS 8: Stable retry payload");

        const stale = await sync.markUsageSynced(
            connection,
            {
                usageRecordId: usage._id,
                claimToken: first.claimToken,
                stripeEventId: identifier
            }
        );

        assert.equal(stale.updated, false);

        console.log("PASS 9: Stale token rejected");

        // Simulate successful Stripe acceptance.
        // No Stripe API call is performed.

        const synced = await sync.markUsageSynced(
            connection,
            {
                usageRecordId: usage._id,
                claimToken: second.claimToken,
                stripeEventId: identifier
            }
        );

        assert.equal(synced.updated, true);
        assert.equal(synced.syncStatus, "synced");

        console.log("PASS 10: Successful finalization");

        const duplicate = await claim();

        assert.equal(duplicate.claimed, false);

        assert.equal(
            await UsageSyncLog.countDocuments({
                usageRecordId: usage._id,
                status: "success"
            }),
            1
        );

        console.log("PASS 11: Duplicate sync prevented");

        // Create another synthetic record
        // for expired lease testing.

        usage = await TenantUsage.create({
            tenantId,
            metric: "api_requests",
            quantity: 15,
            periodStart: new Date(
                periodStart.getTime() - day
            ),
            periodEnd: periodStart,
            syncStatus: "pending"
        });

        const expiredClaim = await claim();

        assert.equal(expiredClaim.claimed, true);

        await TenantUsage.updateOne(
            { _id: usage._id, tenantId },
            {
                $set: {
                    leaseExpiresAt: new Date(
                        Date.now() - 1000
                    )
                }
            }
        );

        const recovery =
            await sync.recoverExpiredClaims(
                connection,
                { usageRecordId: usage._id }
            );

        assert.equal(recovery.recovered, 1);

        const recovered =
            await TenantUsage.findById(usage._id).lean();

        assert.equal(recovered.syncStatus, "failed");
        assert.equal(recovered.failureType, "uncertain");
        assert.equal(recovered.nextRetryAt, null);

        assert.equal(
            recovered.idempotencyKey,
            expiredClaim.idempotencyKey
        );

        console.log("PASS 12: Expired lease recovery");

        const uncertainRetry = await claim();

        assert.equal(uncertainRetry.claimed, false);

        console.log(
            "PASS 13: Unsafe uncertain retry blocked"
        );

        console.log(
            "\nAll synchronization lifecycle checks passed."
        );

    } finally {
        try {
            // Remove only this test's synthetic records.

            await UsageSyncLog.deleteMany({ tenantId });
            await TenantUsage.deleteMany({ tenantId });
            await TenantBilling.deleteMany({ tenantId });

            console.log("Test fixtures cleaned successfully");
        } finally {
            await mongoose.disconnect();
        }
    }
});