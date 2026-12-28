const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const TenantUsageSchema = require("../../models/TenantUsage");
const { USAGE_METRICS, USAGE_SYNC_STATUS, DAY_IN_MS } = require("../../constants/billing");
const {
    MAX_HISTORY_DAYS,
    parseUtcDateString,
    getCurrentAndPreviousUsage,
    getUsageHistory
} = require("../../services/billingUsage.service");

function createMockMasterConnection(usageDocs = [], billingRecords = []) {
    const conn = mongoose.createConnection();
    Object.defineProperty(conn, "readyState", { value: 1, configurable: true });
    Object.defineProperty(conn, "name", { value: "tenantos_master", configurable: true });

    const TenantUsage = conn.models.TenantUsage || conn.model("TenantUsage", TenantUsageSchema);
    const recordedPipelines = [];

    TenantUsage.aggregate = async (pipeline) => {
        recordedPipelines.push(pipeline);
        const matchStage = pipeline.find((stage) => stage.$match)?.$match || {};
        const groupStage = pipeline.find((stage) => stage.$group)?.$group || {};

        const filtered = usageDocs.filter((doc) => {
            if (matchStage.tenantId && doc.tenantId !== matchStage.tenantId) {
                return false;
            }
            if (matchStage.metric && doc.metric !== matchStage.metric) {
                return false;
            }
            if (matchStage.periodStart) {
                const ts = new Date(doc.periodStart).getTime();
                if (matchStage.periodStart.$gte && ts < new Date(matchStage.periodStart.$gte).getTime()) {
                    return false;
                }
                if (matchStage.periodStart.$lt && ts >= new Date(matchStage.periodStart.$lt).getTime()) {
                    return false;
                }
            }
            return true;
        });

        if (groupStage._id === null) {
            if (filtered.length === 0) {
                return [];
            }

            let totalQuantity = 0;
            let pendingQuantity = 0;
            let processingQuantity = 0;
            let syncedQuantity = 0;
            let failedQuantity = 0;
            let maxUpdatedAt = 0;

            for (const doc of filtered) {
                const qty = Number(doc.quantity || 0);
                totalQuantity += qty;
                if (doc.syncStatus === USAGE_SYNC_STATUS.PENDING) pendingQuantity += qty;
                else if (doc.syncStatus === USAGE_SYNC_STATUS.PROCESSING) processingQuantity += qty;
                else if (doc.syncStatus === USAGE_SYNC_STATUS.SYNCED) syncedQuantity += qty;
                else if (doc.syncStatus === USAGE_SYNC_STATUS.FAILED) failedQuantity += qty;

                const ts = doc.updatedAt ? new Date(doc.updatedAt).getTime() : 0;
                if (ts > maxUpdatedAt) {
                    maxUpdatedAt = ts;
                }
            }

            return [
                {
                    _id: null,
                    totalQuantity,
                    daysWithUsage: filtered.length,
                    pendingQuantity,
                    processingQuantity,
                    syncedQuantity,
                    failedQuantity,
                    lastRecordedAt: maxUpdatedAt ? new Date(maxUpdatedAt) : null
                }
            ];
        }

        const grouped = new Map();
        for (const doc of filtered) {
            const key = new Date(doc.periodStart).toISOString().slice(0, 10);
            const entry = grouped.get(key) || {
                _id: key,
                quantity: 0,
                syncStatuses: new Set(),
                lastRecordedAt: null
            };
            entry.quantity += Number(doc.quantity || 0);
            if (doc.syncStatus) {
                entry.syncStatuses.add(doc.syncStatus);
            }
            if (doc.updatedAt) {
                const candidate = new Date(doc.updatedAt);
                if (!entry.lastRecordedAt || candidate > entry.lastRecordedAt) {
                    entry.lastRecordedAt = candidate;
                }
            }
            grouped.set(key, entry);
        }

        return Array.from(grouped.values())
            .map((entry) => ({
                _id: entry._id,
                quantity: entry.quantity,
                syncStatuses: Array.from(entry.syncStatuses),
                lastRecordedAt: entry.lastRecordedAt
            }))
            .sort((a, b) => a._id.localeCompare(b._id));
    };

    conn.collection = (name) => {
        if (name !== "tenant_billing") {
            throw new Error(`Unexpected collection lookup: ${name}`);
        }
        return {
            findOne: async (query) =>
                billingRecords.find((record) => record.tenantId === query.tenantId) || null
        };
    };

    return { conn, recordedPipelines };
}

describe("Billing Usage Service — Aggregation, Calendar Periods & History", () => {
    it("parses valid UTC dates and rejects malformed or impossible calendar dates", () => {
        const parsed = parseUtcDateString("2026-02-28", "from");
        assert.equal(parsed.toISOString(), "2026-02-28T00:00:00.000Z");

        for (const bad of ["2026-02-30", "2026-04-31", "2026-13-01", "2026/02/01", "invalid", ""]) {
            assert.throws(
                () => parseUtcDateString(bad, "from"),
                (err) => err.statusCode === 400 && err.code === "BILLING_INVALID_DATE_RANGE"
            );
        }
    });

    it("computes Dec->Jan, Jan 31->Feb 28/29, leap-year Feb, and unequal-length monthly periods without duration subtraction", async () => {
        // Dec 1 -> Jan 1 (31 days): previous period must be Nov 1 -> Dec 1 (30 days), NOT Oct 31!
        const { conn: decConn } = createMockMasterConnection(
            [
                {
                    tenantId: "tenant_acme",
                    metric: USAGE_METRICS.API_REQUESTS,
                    periodStart: new Date("2026-10-31T00:00:00.000Z"),
                    quantity: 999,
                    syncStatus: "synced"
                },
                {
                    tenantId: "tenant_acme",
                    metric: USAGE_METRICS.API_REQUESTS,
                    periodStart: new Date("2026-11-01T00:00:00.000Z"),
                    quantity: 45,
                    syncStatus: "synced"
                },
                {
                    tenantId: "tenant_acme",
                    metric: USAGE_METRICS.API_REQUESTS,
                    periodStart: new Date("2026-12-01T00:00:00.000Z"),
                    quantity: 30,
                    syncStatus: "synced"
                },
                {
                    tenantId: "tenant_acme",
                    metric: USAGE_METRICS.API_REQUESTS,
                    periodStart: new Date("2026-12-31T00:00:00.000Z"),
                    quantity: 70,
                    syncStatus: "pending"
                },
                {
                    tenantId: "tenant_acme",
                    metric: USAGE_METRICS.API_REQUESTS,
                    periodStart: new Date("2027-01-01T00:00:00.000Z"),
                    quantity: 500,
                    syncStatus: "pending"
                }
            ],
            [
                {
                    tenantId: "tenant_acme",
                    billingPeriodStart: new Date("2026-12-01T00:00:00.000Z"),
                    billingPeriodEnd: new Date("2027-01-01T00:00:00.000Z")
                }
            ]
        );

        const decUsage = await getCurrentAndPreviousUsage("tenant_acme", { masterConnection: decConn });
        assert.equal(decUsage.periodStrategy, "calendar_month_inferred");
        assert.equal(decUsage.currentPeriod.start, "2026-12-01T00:00:00.000Z");
        assert.equal(decUsage.currentPeriod.end, "2027-01-01T00:00:00.000Z");
        assert.equal(decUsage.currentPeriod.quantity, 100);
        assert.equal(decUsage.previousPeriod.start, "2026-11-01T00:00:00.000Z");
        assert.equal(decUsage.previousPeriod.end, "2026-12-01T00:00:00.000Z");
        assert.equal(decUsage.previousPeriod.quantity, 45);
        assert.equal(decUsage.currentPeriod.isUtcMidnightAligned, true);
        assert.equal(decUsage.currentPeriod.isApproximate, false);

        // Jan 1 -> Feb 1 crosses year back to Dec 1
        const { conn: janConn } = createMockMasterConnection([], [
            {
                tenantId: "tenant_acme",
                billingPeriodStart: new Date("2027-01-01T00:00:00.000Z"),
                billingPeriodEnd: new Date("2027-02-01T00:00:00.000Z")
            }
        ]);
        const janUsage = await getCurrentAndPreviousUsage("tenant_acme", { masterConnection: janConn });
        assert.equal(janUsage.previousPeriod.start, "2026-12-01T00:00:00.000Z");
        assert.equal(janUsage.previousPeriod.end, "2027-01-01T00:00:00.000Z");

        // Jan 31 -> Feb 28 (month-end clamping) -> previous Dec 31 -> Jan 31
        const { conn: jan31Conn } = createMockMasterConnection([], [
            {
                tenantId: "tenant_acme",
                billingPeriodStart: new Date("2026-01-31T00:00:00.000Z"),
                billingPeriodEnd: new Date("2026-02-28T00:00:00.000Z")
            }
        ]);
        const jan31Usage = await getCurrentAndPreviousUsage("tenant_acme", { masterConnection: jan31Conn });
        assert.equal(jan31Usage.previousPeriod.start, "2025-12-31T00:00:00.000Z");
        assert.equal(jan31Usage.previousPeriod.end, "2026-01-31T00:00:00.000Z");

        // Month-end anchor 31 transitioning Feb 28 -> Mar 31 with explicit interval metadata -> Jan 31
        const { conn: febAnchor31Conn } = createMockMasterConnection([], [
            {
                tenantId: "tenant_acme",
                billingPeriodStart: new Date("2026-02-28T00:00:00.000Z"),
                billingPeriodEnd: new Date("2026-03-31T00:00:00.000Z"),
                billingInterval: "month",
                billingCycleAnchorDay: 31
            }
        ]);
        const febAnchorUsage = await getCurrentAndPreviousUsage("tenant_acme", { masterConnection: febAnchor31Conn });
        assert.equal(febAnchorUsage.periodStrategy, "explicit_calendar_interval");
        assert.equal(febAnchorUsage.previousPeriod.start, "2026-01-31T00:00:00.000Z");

        // Leap-year Feb 29 -> Mar 29 -> previous Jan 29 -> Feb 29
        const { conn: leapConn } = createMockMasterConnection([], [
            {
                tenantId: "tenant_acme",
                billingPeriodStart: new Date("2024-02-29T00:00:00.000Z"),
                billingPeriodEnd: new Date("2024-03-29T00:00:00.000Z")
            }
        ]);
        const leapUsage = await getCurrentAndPreviousUsage("tenant_acme", { masterConnection: leapConn });
        assert.equal(leapUsage.previousPeriod.start, "2024-01-29T00:00:00.000Z");
        assert.equal(leapUsage.previousPeriod.end, "2024-02-29T00:00:00.000Z");

        // Mar 1 -> Apr 1 in leap year -> previous Feb 1 -> Mar 1
        const { conn: leapMarConn } = createMockMasterConnection([], [
            {
                tenantId: "tenant_acme",
                billingPeriodStart: new Date("2024-03-01T00:00:00.000Z"),
                billingPeriodEnd: new Date("2024-04-01T00:00:00.000Z")
            }
        ]);
        const leapMarUsage = await getCurrentAndPreviousUsage("tenant_acme", { masterConnection: leapMarConn });
        assert.equal(leapMarUsage.previousPeriod.start, "2024-02-01T00:00:00.000Z");
    });

    it("flags non-midnight subscription boundaries transparently without rounding and reports per-status breakdown", async () => {
        const usageDocs = [
            {
                tenantId: "tenant_acme",
                metric: USAGE_METRICS.API_REQUESTS,
                periodStart: new Date("2026-12-16T00:00:00.000Z"),
                quantity: 20,
                syncStatus: USAGE_SYNC_STATUS.SYNCED
            },
            {
                tenantId: "tenant_acme",
                metric: USAGE_METRICS.API_REQUESTS,
                periodStart: new Date("2026-12-17T00:00:00.000Z"),
                quantity: 10,
                syncStatus: USAGE_SYNC_STATUS.PENDING
            },
            {
                tenantId: "tenant_acme",
                metric: USAGE_METRICS.API_REQUESTS,
                periodStart: new Date("2026-12-18T00:00:00.000Z"),
                quantity: 5,
                syncStatus: USAGE_SYNC_STATUS.FAILED
            },
            {
                tenantId: "tenant_globex",
                metric: USAGE_METRICS.API_REQUESTS,
                periodStart: new Date("2026-12-17T00:00:00.000Z"),
                quantity: 9999,
                syncStatus: USAGE_SYNC_STATUS.SYNCED
            }
        ];

        const billingRecords = [
            {
                tenantId: "tenant_acme",
                billingPeriodStart: new Date("2026-12-15T14:30:00.000Z"),
                billingPeriodEnd: new Date("2027-01-15T14:30:00.000Z")
            }
        ];

        const { conn } = createMockMasterConnection(usageDocs, billingRecords);
        const result = await getCurrentAndPreviousUsage("tenant_acme", { masterConnection: conn });

        assert.equal(result.periodSource, "tenant_billing");
        assert.equal(result.currentPeriod.start, "2026-12-15T14:30:00.000Z");
        assert.equal(result.currentPeriod.end, "2027-01-15T14:30:00.000Z");
        assert.equal(result.currentPeriod.isUtcMidnightAligned, false);
        assert.equal(result.currentPeriod.isApproximate, true);
        assert.equal(result.currentPeriod.requiresFinerGrainedTracking, true);
        assert.equal(result.currentPeriod.bucketAlignment, "subday_unaligned_daily_buckets");
        assert.ok(result.currentPeriod.alignmentPolicy);

        assert.equal(result.currentPeriod.quantity, 35);
        assert.deepEqual(result.currentPeriod.bySyncStatus, {
            pending: 10,
            processing: 0,
            synced: 20,
            failed: 5
        });
    });

    it("falls back safely to provisional UTC month when billingPeriodStart/End are missing or invalid", async () => {
        const { conn: missingConn } = createMockMasterConnection([], []);
        const missingRes = await getCurrentAndPreviousUsage("tenant_acme", {
            masterConnection: missingConn,
            now: new Date("2026-12-20T09:00:00.000Z")
        });

        assert.equal(missingRes.periodSource, "provisional_utc_month_fallback");
        assert.equal(missingRes.isProvisionalPeriod, true);
        assert.equal(missingRes.periodIssue, undefined);
        assert.equal(missingRes.currentPeriod.start, "2026-12-01T00:00:00.000Z");
        assert.equal(missingRes.currentPeriod.end, "2027-01-01T00:00:00.000Z");
        assert.equal(missingRes.currentPeriod.quantity, 0);

        const { conn: invalidConn } = createMockMasterConnection([], [
            {
                tenantId: "tenant_acme",
                billingPeriodStart: new Date("2026-12-15T00:00:00.000Z"),
                billingPeriodEnd: new Date("2026-12-10T00:00:00.000Z")
            }
        ]);
        const invalidRes = await getCurrentAndPreviousUsage("tenant_acme", {
            masterConnection: invalidConn,
            now: new Date("2026-12-20T09:00:00.000Z")
        });
        assert.equal(invalidRes.periodSource, "provisional_utc_month_fallback");
        assert.equal(invalidRes.isProvisionalPeriod, true);
        assert.equal(invalidRes.periodIssue, "incomplete_or_invalid_billing_period");
    });

    it("returns daily UTC usage history with accurate dayCount when includeZeroDays is false", async () => {
        const usageDocs = [
            {
                tenantId: "tenant_acme",
                metric: USAGE_METRICS.API_REQUESTS,
                periodStart: new Date("2026-12-01T00:00:00.000Z"),
                quantity: 14,
                syncStatus: "synced",
                updatedAt: new Date("2026-12-01T23:59:00.000Z")
            },
            {
                tenantId: "tenant_acme",
                metric: USAGE_METRICS.API_REQUESTS,
                periodStart: new Date("2026-12-03T00:00:00.000Z"),
                quantity: 27,
                syncStatus: "pending",
                updatedAt: new Date("2026-12-03T12:00:00.000Z")
            },
            {
                tenantId: "tenant_globex",
                metric: USAGE_METRICS.API_REQUESTS,
                periodStart: new Date("2026-12-02T00:00:00.000Z"),
                quantity: 888,
                syncStatus: "pending"
            }
        ];

        const { conn, recordedPipelines } = createMockMasterConnection(usageDocs);
        const history = await getUsageHistory(
            "tenant_acme",
            { from: "2026-12-01", to: "2026-12-03" },
            { masterConnection: conn }
        );

        assert.equal(history.requestedDayCount, 3);
        assert.equal(history.dayCount, 3);
        assert.equal(history.totalQuantity, 41);
        assert.equal(history.days.length, 3);

        const matchStage = recordedPipelines[0][0].$match;
        assert.equal(matchStage.tenantId, "tenant_acme");
        assert.equal(
            matchStage.periodStart.$lt.toISOString(),
            new Date(Date.UTC(2026, 11, 3) + DAY_IN_MS).toISOString()
        );

        const nonZeroOnly = await getUsageHistory(
            "tenant_acme",
            { from: "2026-12-01", to: "2026-12-03", includeZeroDays: false },
            { masterConnection: conn }
        );
        assert.equal(nonZeroOnly.includeZeroDays, false);
        assert.equal(nonZeroOnly.requestedDayCount, 3);
        assert.equal(nonZeroOnly.dayCount, 2);
        assert.equal(nonZeroOnly.days.length, 2);
        assert.equal(nonZeroOnly.totalQuantity, 41);
    });

    it("rejects inverted date bounds and ranges exceeding MAX_HISTORY_DAYS", async () => {
        const { conn } = createMockMasterConnection([]);

        await assert.rejects(
            () =>
                getUsageHistory(
                    "tenant_acme",
                    { from: "2026-12-10", to: "2026-12-01" },
                    { masterConnection: conn }
                ),
            (err) => err.statusCode === 400 && err.code === "BILLING_INVALID_DATE_RANGE"
        );

        await assert.rejects(
            () =>
                getUsageHistory(
                    "tenant_acme",
                    { from: "2026-01-01", to: "2026-04-15" },
                    { masterConnection: conn }
                ),
            (err) => err.statusCode === 400 && err.code === "BILLING_INVALID_DATE_RANGE"
        );

        const boundary = await getUsageHistory(
            "tenant_acme",
            { from: "2026-01-01", to: "2026-03-31" },
            { masterConnection: conn }
        );
        assert.equal(boundary.dayCount, MAX_HISTORY_DAYS);
    });

    it("rejects invalid tenantId and non-master connections", async () => {
        const wrongConn = mongoose.createConnection();
        Object.defineProperty(wrongConn, "readyState", { value: 1, configurable: true });
        Object.defineProperty(wrongConn, "name", { value: "tenantos_acme", configurable: true });

        await assert.rejects(
            () => getCurrentAndPreviousUsage("bad tenant!", { masterConnection: wrongConn }),
            (err) => err.code === "INVALID_TENANT_CONTEXT"
        );

        await assert.rejects(
            () => getCurrentAndPreviousUsage("tenant_acme", { masterConnection: wrongConn }),
            /tenantos_master|master/i
        );
    });
});
