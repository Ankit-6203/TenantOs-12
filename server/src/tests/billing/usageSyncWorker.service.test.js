const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const {
    createUsageSyncWorker
} = require("../../services/usageSyncWorker.service");

const connection = { name: "tenantos_master" };

const record = {
    _id: "6b2bd679952e4cfa24e26277"
};

const payload = {
    customerId: "cus_test123",
    quantity: 25,
    timestamp: 1798588799,
    identifier: "usage_6b2bd679952e4cfa24e26277_v1"
};

const claimResult = {
    claimed: true,
    claimToken: "claim-token-123",
    payload
};

function createDependencies(overrides = {}) {
    const calls = {
        recover: 0,
        eligible: 0,
        claim: 0,
        submit: 0,
        synced: 0,
        failed: 0
    };

    const dependencies = {
        connection,
        workerId: "test-worker",
        logger: { info() {}, error() {}, warn() {} },

        recoverExpired: async () => {
            calls.recover++;
            return {
                inspected: 0,
                recovered: 0,
                reconciliationRequired: 0
            };
        },

        getMeterEventName: () => "api_requests",

        getEligible: async () => {
            calls.eligible++;
            return [record];
        },

        claim: async () => {
            calls.claim++;
            return claimResult;
        },

        submitMeterEvent: async () => {
            calls.submit++;
            return {
                submitted: true,
                identifier: payload.identifier
            };
        },

        markSynced: async () => {
            calls.synced++;
            return { updated: true };
        },

        markFailed: async () => {
            calls.failed++;
            return {
                updated: true,
                reconciliationRequired: false
            };
        },

        ...overrides
    };

    return { dependencies, calls };
}

describe("Usage Sync Worker", () => {
    it("successfully claims, submits and finalizes a usage record", async () => {
        const { dependencies, calls } = createDependencies();

        const worker = createUsageSyncWorker(dependencies);
        const result = await worker.runOnce();

        assert.equal(result.synced, 1);
        assert.equal(result.failed, 0);
        assert.equal(calls.recover, 1);
        assert.equal(calls.claim, 1);
        assert.equal(calls.submit, 1);
        assert.equal(calls.synced, 1);
    });

    it("does not submit when a record cannot be claimed", async () => {
        const { dependencies, calls } = createDependencies({
            claim: async () => ({
                claimed: false,
                reason: "NOT_ELIGIBLE"
            })
        });

        const worker = createUsageSyncWorker(dependencies);
        const result = await worker.runOnce();

        assert.equal(result.notClaimed, 1);
        assert.equal(calls.submit, 0);
        assert.equal(calls.synced, 0);
    });

    it("persists retryable Stripe failures", async () => {
        const { dependencies, calls } = createDependencies({
            submitMeterEvent: async () => {
                const error = new Error("Rate limited");
                error.failureType = "retryable";
                error.syncErrorCode = "RATE_LIMIT";
                throw error;
            }
        });

        const worker = createUsageSyncWorker(dependencies);
        const result = await worker.runOnce();

        assert.equal(result.failed, 1);
        assert.equal(calls.failed, 1);
        assert.equal(calls.synced, 0);
    });

    it("persists permanent Stripe failures", async () => {
        let capturedFailure;

        const { dependencies, calls } = createDependencies({
            submitMeterEvent: async () => {
                const error = new Error("Invalid configuration");
                error.failureType = "permanent";
                error.syncErrorCode = "INVALID_CONFIGURATION";
                throw error;
            },
            markFailed: async (conn, args) => {
                capturedFailure = args;
                return { updated: true };
            }
        });

        const worker = createUsageSyncWorker(dependencies);
        const result = await worker.runOnce();

        assert.equal(result.failed, 1);
        assert.equal(calls.synced, 0);
        assert.equal(capturedFailure.failureType, "permanent");
        assert.equal(capturedFailure.errorCode, "INVALID_CONFIGURATION");
    });

    it("defaults unknown Stripe errors to uncertain outcome", async () => {
        let capturedFailure;

        const { dependencies } = createDependencies({
            submitMeterEvent: async () => {
                throw new Error("Unknown provider outcome");
            },
            markFailed: async (conn, args) => {
                capturedFailure = args;
                return {
                    updated: true,
                    reconciliationRequired: true
                };
            }
        });

        const worker = createUsageSyncWorker(dependencies);
        const result = await worker.runOnce();

        assert.equal(result.failed, 1);
        assert.equal(result.reconciliationRequired, 1);
        assert.equal(capturedFailure.failureType, "uncertain");
        assert.equal(capturedFailure.errorCode, "UNKNOWN_OUTCOME");
    });

    it("does not finalize a Stripe response with a mismatched identifier", async () => {
        const { dependencies, calls } = createDependencies({
            submitMeterEvent: async () => ({
                submitted: true,
                identifier: "different-identifier"
            })
        });

        const worker = createUsageSyncWorker(dependencies);
        const result = await worker.runOnce();

        assert.equal(result.uncertain, 1);
        assert.equal(calls.synced, 0);
        assert.equal(calls.failed, 0);
    });

    it("reports uncertainty when database finalization fails after Stripe accepts", async () => {
        const { dependencies, calls } = createDependencies({
            markSynced: async () => {
                throw new Error("Database unavailable");
            }
        });

        const worker = createUsageSyncWorker(dependencies);
        const result = await worker.runOnce();

        assert.equal(result.persistenceErrors, 1);
        assert.equal(result.uncertain, 1);
        assert.equal(calls.submit, 1);
        assert.equal(calls.failed, 0);
    });

    it("does not count a stale claim as synchronized", async () => {
        const { dependencies } = createDependencies({
            markSynced: async () => ({
                updated: false,
                reason: "STALE_OR_INVALID_CLAIM"
            })
        });

        const worker = createUsageSyncWorker(dependencies);
        const result = await worker.runOnce();

        assert.equal(result.synced, 0);
        assert.equal(result.staleClaims, 1);
        assert.equal(result.uncertain, 1);
    });

    it("includes expired claim recovery in cycle results", async () => {
        const { dependencies } = createDependencies({
            recoverExpired: async () => ({
                inspected: 3,
                recovered: 2,
                reconciliationRequired: 2
            }),
            getEligible: async () => []
        });

        const worker = createUsageSyncWorker(dependencies);
        const result = await worker.runOnce();

        assert.equal(result.inspected, 3);
        assert.equal(result.recovered, 2);
        assert.equal(result.reconciliationRequired, 2);
        assert.equal(result.eligible, 0);
    });

    it("prevents overlapping cycles", async () => {
        let releaseRecovery;
        let recoveryCalls = 0;

        const { dependencies } = createDependencies({
            recoverExpired: () => {
                recoveryCalls++;
                return new Promise(resolve => {
                    releaseRecovery = resolve;
                });
            }
        });

        const worker = createUsageSyncWorker(dependencies);

        const firstCycle = worker.runOnce();

        // Wait until the first cycle has entered recovery.
        while (!releaseRecovery) {
            await new Promise(resolve => setImmediate(resolve));
        }

        const secondResult = await worker.runOnce();

        assert.equal(secondResult.skipped, true);
        assert.equal(secondResult.reason, "CYCLE_ALREADY_RUNNING");

        releaseRecovery({
            inspected: 0,
            recovered: 0,
            reconciliationRequired: 0
        });

        await firstCycle;

        assert.equal(recoveryCalls, 1);
    });

    it("stops accepting new cycles after stop()", async () => {
        const { dependencies } = createDependencies();
        const worker = createUsageSyncWorker(dependencies);

        await worker.stop();

        const result = await worker.runOnce();

        assert.equal(result.skipped, true);
        assert.equal(result.reason, "WORKER_STOPPING");
    });

    it("rejects invalid worker configuration", () => {
        assert.throws(
            () => createUsageSyncWorker({}),
            /Master database connection is required/
        );

        assert.throws(
            () => createUsageSyncWorker({
                connection,
                intervalMs: 500
            }),
            /intervalMs/
        );

        assert.throws(
            () => createUsageSyncWorker({
                connection,
                batchSize: 501
            }),
            /batchSize/
        );

        assert.throws(
            () => createUsageSyncWorker({
                connection,
                workerId: " "
            }),
            /workerId/
        );
    });
});
