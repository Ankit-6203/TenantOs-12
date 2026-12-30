const { randomUUID } = require("node:crypto");

const {
    getEligibleUsageRecords,
    claimUsageRecord,
    markUsageSynced,
    markUsageFailed,
    recoverExpiredClaims
} = require("./usageSyncStore.service");

const {
    submitUsageMeterEvent,
    getStripeMeterEventName
} = require("./stripe.service");

const DEFAULT_INTERVAL_MS = 60_000;
const DEFAULT_BATCH_SIZE = 100;

const VALID_FAILURE_TYPES = new Set([
    "retryable",
    "permanent",
    "uncertain"
]);

const VALID_ERROR_CODES = new Set([
    "NETWORK_ERROR",
    "RATE_LIMIT",
    "PROVIDER_ERROR",
    "INVALID_CONFIGURATION",
    "DATABASE_ERROR",
    "LEASE_EXPIRED",
    "UNKNOWN_OUTCOME"
]);

function createUsageSyncWorker(options = {}) {
    const {
        connection,
        workerId = `usage-sync-${randomUUID()}`,
        intervalMs = DEFAULT_INTERVAL_MS,
        batchSize = DEFAULT_BATCH_SIZE,
        logger = console,
        getEligible = getEligibleUsageRecords,
        claim = claimUsageRecord,
        markSynced = markUsageSynced,
        markFailed = markUsageFailed,
        recoverExpired = recoverExpiredClaims,
        submitMeterEvent = submitUsageMeterEvent,
        getMeterEventName = getStripeMeterEventName
    } = options;

    if (!connection) {
        throw new Error("Master database connection is required");
    }

    if (!Number.isSafeInteger(intervalMs) || intervalMs < 1000) {
        throw new Error("intervalMs must be an integer of at least 1000");
    }

    if (
        !Number.isSafeInteger(batchSize) ||
        batchSize < 1 ||
        batchSize > 500
    ) {
        throw new Error("batchSize must be between 1 and 500");
    }

    if (typeof workerId !== "string" || !workerId.trim()) {
        throw new Error("workerId must be a non-empty string");
    }

    let timer = null;
    let inFlight = null;
    let stopping = false;

    const log = (level, ...args) => {
        try {
            if (typeof logger?.[level] === "function") {
                logger[level](...args);
            }
        } catch {
            // Logging must never interrupt usage synchronization.
        }
    };

    async function processRecord(record, meterEventName, stats) {
        let claimResult;

        try {
            claimResult = await claim(connection, {
                usageRecordId: record._id,
                workerId,
                meterEventName
            });
        } catch (error) {
            stats.claimErrors++;
            log("error", "Usage claim failed:", error.code || error.name || "UNKNOWN_ERROR");
            return;
        }

        if (!claimResult?.claimed) {
            stats.notClaimed++;
            return;
        }

        let stripeResult;

        try {
            stripeResult = await submitMeterEvent(claimResult.payload);
        } catch (error) {
            const failureType = VALID_FAILURE_TYPES.has(error.failureType)
                ? error.failureType
                : "uncertain";

            const errorCode = VALID_ERROR_CODES.has(error.syncErrorCode)
                ? error.syncErrorCode
                : "UNKNOWN_OUTCOME";

            try {
                const result = await markFailed(connection, {
                    usageRecordId: record._id,
                    claimToken: claimResult.claimToken,
                    failureType,
                    errorCode
                });

                if (result?.updated) {
                    stats.failed++;
                    if (result.reconciliationRequired) {
                        stats.reconciliationRequired++;
                    }
                } else {
                    stats.staleClaims++;
                }
            } catch (persistenceError) {
                stats.persistenceErrors++;
                log(
                    "error",
                    "Failed to persist Stripe failure:",
                    persistenceError.code || persistenceError.name || "UNKNOWN_ERROR"
                );
            }

            return;
        }

        // Never finalize a response that does not confirm the exact
        // idempotency identifier submitted for this usage record.
        if (
            stripeResult?.submitted !== true ||
            stripeResult.identifier !== claimResult.payload.identifier
        ) {
            stats.uncertain++;
            log("error", "Stripe response identifier mismatch; claim left for recovery");
            return;
        }

        try {
            const result = await markSynced(connection, {
                usageRecordId: record._id,
                claimToken: claimResult.claimToken,
                stripeEventId: stripeResult.identifier
            });

            if (result?.updated) {
                stats.synced++;
            } else {
                stats.staleClaims++;
                stats.uncertain++;
            }
        } catch (error) {
            // Stripe may already have accepted the event. Do not submit it
            // again with a new identifier. Let lease recovery flag uncertainty.
            stats.persistenceErrors++;
            stats.uncertain++;

            log(
                "error",
                "Usage finalization failed; reconciliation may be required:",
                error.code || error.name || "UNKNOWN_ERROR"
            );
        }
    }

    async function executeCycle() {
        const stats = {
            inspected: 0,
            recovered: 0,
            reconciliationRequired: 0,
            eligible: 0,
            synced: 0,
            failed: 0,
            notClaimed: 0,
            claimErrors: 0,
            persistenceErrors: 0,
            staleClaims: 0,
            uncertain: 0
        };

        const recovery = await recoverExpired(connection, {
            limit: batchSize
        });

        stats.inspected = recovery.inspected || 0;
        stats.recovered = recovery.recovered || 0;
        stats.reconciliationRequired =
            recovery.reconciliationRequired || 0;

        const meterEventName = getMeterEventName();

        const records = await getEligible(connection, {
            limit: batchSize
        });

        stats.eligible = records.length;

        for (const record of records) {
            if (stopping) {
                break;
            }

            await processRecord(record, meterEventName, stats);
        }

        log("info", "Usage sync cycle completed:", stats);

        return stats;
    }

    async function runOnce() {
        if (stopping) {
            return { skipped: true, reason: "WORKER_STOPPING" };
        }

        if (inFlight) {
            return { skipped: true, reason: "CYCLE_ALREADY_RUNNING" };
        }

        const cycle = executeCycle();
        inFlight = cycle;

        try {
            return await cycle;
        } finally {
            if (inFlight === cycle) {
                inFlight = null;
            }
        }
    }

    function start() {
        if (timer || stopping) {
            return false;
        }

        log("info", `Usage sync worker started: ${workerId}`);

        runOnce().catch(error => {
            log("error", "Usage sync cycle failed:", error.code || error.name || "UNKNOWN_ERROR");
        });

        timer = setInterval(() => {
            runOnce().catch(error => {
                log("error", "Usage sync cycle failed:", error.code || error.name || "UNKNOWN_ERROR");
            });
        }, intervalMs);

        return true;
    }

    async function stop() {
        stopping = true;

        if (timer) {
            clearInterval(timer);
            timer = null;
        }

        if (inFlight) {
            await inFlight;
        }

        log("info", `Usage sync worker stopped: ${workerId}`);

        return { stopped: true };
    }

    return {
        workerId,
        start,
        stop,
        runOnce
    };
}

module.exports = {
    createUsageSyncWorker,
    DEFAULT_INTERVAL_MS,
    DEFAULT_BATCH_SIZE
};
