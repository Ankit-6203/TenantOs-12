/**
 * Usage aggregation service reading strictly from the master `TenantUsage`
 * model scoped by verified `tenantId` (`req.tenant.tenantId`).
 *
 * Daily UTC bucket alignment policy:
 * `TenantUsage` stores whole UTC daily windows [00:00:00.000Z, next 00:00:00.000Z).
 * When a subscription billing period is UTC-midnight aligned, bucket queries are
 * exact. When a billing period contains non-midnight timestamps (e.g. 14:30 UTC),
 * timestamps are NOT silently rounded; instead, matching buckets in `[start, end)`
 * are explicitly flagged as `bucketAlignment: "subday_unaligned_daily_buckets"`,
 * `isApproximate: true`, `requiresFinerGrainedTracking: true`.
 *
 * Usage status reporting policy (pending Member 2/4 confirmation on `failed` syncs):
 * Period totals include all valid persisted `TenantUsage` records alongside a
 * per-status breakdown (`pending`, `processing`, `synced`, `failed`) so callers
 * can inspect status composition without dropping or double-counting records.
 */

const mongoose = require("mongoose");
const { getTenantUsageModel } = require("../utils/billingModels");
const {
    USAGE_METRICS,
    USAGE_SYNC_STATUS,
    DAY_IN_MS
} = require("../constants/billing");
const {
    assertValidTenantId,
    findTenantBillingByTenantId
} = require("./tenantBillingStore.service");

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MAX_HISTORY_DAYS = 90;
const DEFAULT_HISTORY_DAYS = 30;
const PARTIAL_DAY_POLICY_NOTE =
    "Daily TenantUsage buckets cannot isolate partial-day boundaries; exact sub-day attribution requires UTC-midnight billing periods or finer-grained tracking.";

const createUsageQueryError = (statusCode, code, message) => {
    const error = new Error(message);
    error.statusCode = statusCode;
    error.code = code;
    return error;
};

/**
 * Parses a strict `YYYY-MM-DD` date string into UTC midnight Date without
 * silent calendar rollover (e.g. rejects `2026-02-30` and `2026-13-01`).
 */
function parseUtcDateString(dateStr, fieldName = "date") {
    if (typeof dateStr !== "string") {
        throw createUsageQueryError(
            400,
            "BILLING_INVALID_DATE_RANGE",
            `Invalid ${fieldName} parameter; expected YYYY-MM-DD`
        );
    }

    const trimmed = dateStr.trim();
    const match = ISO_DATE_PATTERN.exec(trimmed);
    if (!match) {
        throw createUsageQueryError(
            400,
            "BILLING_INVALID_DATE_RANGE",
            `Invalid ${fieldName} parameter; expected YYYY-MM-DD`
        );
    }

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);

    const utcTimestamp = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
    const parsed = new Date(utcTimestamp);

    if (
        Number.isNaN(parsed.getTime()) ||
        parsed.getUTCFullYear() !== year ||
        parsed.getUTCMonth() !== month - 1 ||
        parsed.getUTCDate() !== day
    ) {
        throw createUsageQueryError(
            400,
            "BILLING_INVALID_DATE_RANGE",
            `Invalid calendar date for ${fieldName}`
        );
    }

    return parsed;
}

const formatUtcDateString = (date) => date.toISOString().slice(0, 10);

const getUtcTodayStart = (now = new Date()) =>
    new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 0, 0, 0, 0));

const getUtcMonthBounds = (year, monthIndex) => {
    const start = new Date(Date.UTC(year, monthIndex, 1, 0, 0, 0, 0));
    const end = new Date(Date.UTC(year, monthIndex + 1, 1, 0, 0, 0, 0));
    return { start, end };
};

const getDaysInUtcMonth = (year, monthIndex) =>
    new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();

const isUtcMidnight = (date) =>
    date.getUTCHours() === 0 &&
    date.getUTCMinutes() === 0 &&
    date.getUTCSeconds() === 0 &&
    date.getUTCMilliseconds() === 0;

/**
 * Adds or subtracts UTC calendar months while clamping to the last day of the
 * target month (preserving end-of-month anchors such as Jan 31 -> Feb 28/29 -> Dec 31).
 */
const addUtcMonthsClamped = (date, deltaMonths, preferredAnchorDay = null) => {
    const startYear = date.getUTCFullYear();
    const startMonth = date.getUTCMonth();
    const totalMonths = startYear * 12 + startMonth + deltaMonths;
    const targetYear = Math.floor(totalMonths / 12);
    const targetMonth = ((totalMonths % 12) + 12) % 12;
    const anchorDay = Number.isInteger(preferredAnchorDay) && preferredAnchorDay >= 1
        ? preferredAnchorDay
        : date.getUTCDate();
    const maxDay = getDaysInUtcMonth(targetYear, targetMonth);
    const clampedDay = Math.min(anchorDay, maxDay);

    return new Date(
        Date.UTC(
            targetYear,
            targetMonth,
            clampedDay,
            date.getUTCHours(),
            date.getUTCMinutes(),
            date.getUTCSeconds(),
            date.getUTCMilliseconds()
        )
    );
};

const hasSameUtcTimeOfDay = (a, b) =>
    a.getUTCHours() === b.getUTCHours() &&
    a.getUTCMinutes() === b.getUTCMinutes() &&
    a.getUTCSeconds() === b.getUTCSeconds() &&
    a.getUTCMilliseconds() === b.getUTCMilliseconds();

const inferCalendarMonthSpan = (start, end, preferredAnchorDay = null) => {
    if (!hasSameUtcTimeOfDay(start, end)) {
        return null;
    }

    const monthsDelta =
        (end.getUTCFullYear() - start.getUTCFullYear()) * 12 +
        (end.getUTCMonth() - start.getUTCMonth());

    if (monthsDelta < 1) {
        return null;
    }

    const anchorCandidates = new Set();
    if (Number.isInteger(preferredAnchorDay) && preferredAnchorDay >= 1 && preferredAnchorDay <= 31) {
        anchorCandidates.add(preferredAnchorDay);
    }

    // Standard day-of-month anchor (e.g. 1st -> 1st, 15th -> 15th)
    anchorCandidates.add(start.getUTCDate());

    // Month-end billing anchors where end date equals the target month's end (e.g. Feb 28 -> Mar 31)
    if (start.getUTCDate() === getDaysInUtcMonth(start.getUTCFullYear(), start.getUTCMonth())) {
        anchorCandidates.add(end.getUTCDate());
        anchorCandidates.add(31);
    }

    for (const candidateAnchor of anchorCandidates) {
        const expectedEnd = addUtcMonthsClamped(start, monthsDelta, candidateAnchor);
        if (expectedEnd.getTime() === end.getTime()) {
            return { monthsDelta, anchorDay: candidateAnchor };
        }
    }

    return null;
};

const parseExplicitDate = (value) => {
    if (!value) {
        return null;
    }
    const parsed = value instanceof Date ? new Date(value.getTime()) : new Date(value);
    return Number.isFinite(parsed.getTime()) ? parsed : null;
};

const buildAlignmentMetadata = (start, end) => {
    const aligned = isUtcMidnight(start) && isUtcMidnight(end);
    return {
        isUtcMidnightAligned: aligned,
        isApproximate: !aligned,
        requiresFinerGrainedTracking: !aligned,
        bucketAlignment: aligned ? "exact_utc_midnight" : "subday_unaligned_daily_buckets",
        ...(aligned ? {} : { alignmentPolicy: PARTIAL_DAY_POLICY_NOTE })
    };
};

const resolveCurrentAndPreviousPeriods = (billingRecord, now = new Date()) => {
    const hasStartField = billingRecord && billingRecord.billingPeriodStart !== undefined && billingRecord.billingPeriodStart !== null;
    const hasEndField = billingRecord && billingRecord.billingPeriodEnd !== undefined && billingRecord.billingPeriodEnd !== null;

    const start = parseExplicitDate(billingRecord?.billingPeriodStart);
    const end = parseExplicitDate(billingRecord?.billingPeriodEnd);

    if (start && end && start.getTime() < end.getTime()) {
        const rawInterval = typeof billingRecord?.billingInterval === "string"
            ? billingRecord.billingInterval.trim().toLowerCase()
            : null;
        const intervalCount =
            Number.isSafeInteger(billingRecord?.billingIntervalCount) &&
            billingRecord.billingIntervalCount > 0
                ? billingRecord.billingIntervalCount
                : 1;
        const preferredAnchorDay =
            Number.isSafeInteger(billingRecord?.billingCycleAnchorDay) &&
            billingRecord.billingCycleAnchorDay >= 1 &&
            billingRecord.billingCycleAnchorDay <= 31
                ? billingRecord.billingCycleAnchorDay
                : null;

        let previousStart;
        let periodStrategy;

        if (rawInterval === "month" || rawInterval === "year") {
            const months = rawInterval === "year" ? intervalCount * 12 : intervalCount;
            const effectiveAnchor = preferredAnchorDay || start.getUTCDate();
            previousStart = addUtcMonthsClamped(start, -months, effectiveAnchor);
            periodStrategy = "explicit_calendar_interval";
        } else if (rawInterval === "week" || rawInterval === "day") {
            const stepDays = rawInterval === "week" ? intervalCount * 7 : intervalCount;
            previousStart = new Date(start.getTime() - stepDays * DAY_IN_MS);
            periodStrategy = "explicit_fixed_interval";
        } else {
            const inferredMonth = inferCalendarMonthSpan(start, end, preferredAnchorDay);
            if (inferredMonth) {
                previousStart = addUtcMonthsClamped(
                    start,
                    -inferredMonth.monthsDelta,
                    inferredMonth.anchorDay
                );
                periodStrategy = "calendar_month_inferred";
            } else {
                const durationMs = end.getTime() - start.getTime();
                previousStart = new Date(start.getTime() - durationMs);
                periodStrategy = "fixed_duration_inferred";
            }
        }

        const currentAlignment = buildAlignmentMetadata(start, end);
        const previousAlignment = buildAlignmentMetadata(previousStart, start);

        return {
            periodSource: "tenant_billing",
            periodStrategy,
            periodIssue: null,
            isProvisionalPeriod: false,
            current: { start, end, alignment: currentAlignment },
            previous: { start: previousStart, end: new Date(start.getTime()), alignment: previousAlignment }
        };
    }

    const currentYear = now.getUTCFullYear();
    const currentMonth = now.getUTCMonth();
    const current = getUtcMonthBounds(currentYear, currentMonth);
    const previous = getUtcMonthBounds(currentYear, currentMonth - 1);

    const periodIssue =
        billingRecord && (hasStartField || hasEndField)
            ? "incomplete_or_invalid_billing_period"
            : null;

    return {
        periodSource: "provisional_utc_month_fallback",
        periodStrategy: "provisional_utc_month_fallback",
        periodIssue,
        isProvisionalPeriod: true,
        current: {
            ...current,
            alignment: buildAlignmentMetadata(current.start, current.end)
        },
        previous: {
            ...previous,
            alignment: buildAlignmentMetadata(previous.start, previous.end)
        }
    };
};

const emptyStatusBreakdown = () => ({
    [USAGE_SYNC_STATUS.PENDING]: 0,
    [USAGE_SYNC_STATUS.PROCESSING]: 0,
    [USAGE_SYNC_STATUS.SYNCED]: 0,
    [USAGE_SYNC_STATUS.FAILED]: 0
});

const normalizeBucketSummary = (row) => ({
    quantity: Number(row?.totalQuantity || 0),
    daysWithUsage: Number(row?.daysWithUsage || 0),
    bySyncStatus: {
        [USAGE_SYNC_STATUS.PENDING]: Number(row?.pendingQuantity || 0),
        [USAGE_SYNC_STATUS.PROCESSING]: Number(row?.processingQuantity || 0),
        [USAGE_SYNC_STATUS.SYNCED]: Number(row?.syncedQuantity || 0),
        [USAGE_SYNC_STATUS.FAILED]: Number(row?.failedQuantity || 0)
    },
    lastRecordedAt: row?.lastRecordedAt ? new Date(row.lastRecordedAt).toISOString() : null
});

const aggregateUsageWindow = async (TenantUsage, tenantId, start, end) => {
    const pipeline = [
        {
            $match: {
                tenantId,
                metric: USAGE_METRICS.API_REQUESTS,
                periodStart: {
                    $gte: start,
                    $lt: end
                }
            }
        },
        {
            $group: {
                _id: null,
                totalQuantity: { $sum: "$quantity" },
                daysWithUsage: { $sum: 1 },
                pendingQuantity: {
                    $sum: {
                        $cond: [{ $eq: ["$syncStatus", USAGE_SYNC_STATUS.PENDING] }, "$quantity", 0]
                    }
                },
                processingQuantity: {
                    $sum: {
                        $cond: [{ $eq: ["$syncStatus", USAGE_SYNC_STATUS.PROCESSING] }, "$quantity", 0]
                    }
                },
                syncedQuantity: {
                    $sum: {
                        $cond: [{ $eq: ["$syncStatus", USAGE_SYNC_STATUS.SYNCED] }, "$quantity", 0]
                    }
                },
                failedQuantity: {
                    $sum: {
                        $cond: [{ $eq: ["$syncStatus", USAGE_SYNC_STATUS.FAILED] }, "$quantity", 0]
                    }
                },
                lastRecordedAt: { $max: "$updatedAt" }
            }
        }
    ];

    const rows = await TenantUsage.aggregate(pipeline);
    if (!Array.isArray(rows) || rows.length === 0) {
        return {
            quantity: 0,
            daysWithUsage: 0,
            bySyncStatus: emptyStatusBreakdown(),
            lastRecordedAt: null
        };
    }

    return normalizeBucketSummary(rows[0]);
};

/**
 * Returns current and previous billing-period `api_requests` totals for a
 * single verified tenant.
 */
async function getCurrentAndPreviousUsage(tenantId, options = {}) {
    const safeTenantId = assertValidTenantId(tenantId);
    const now = options.now instanceof Date ? options.now : new Date();
    const masterConnection = options.masterConnection || mongoose.connection;

    const TenantUsage = getTenantUsageModel(masterConnection);
    const billingRecord = Object.prototype.hasOwnProperty.call(options, "tenantBilling")
        ? options.tenantBilling
        : await findTenantBillingByTenantId(safeTenantId, { masterConnection });

    const periods = resolveCurrentAndPreviousPeriods(billingRecord, now);

    const [currentSummary, previousSummary] = await Promise.all([
        aggregateUsageWindow(
            TenantUsage,
            safeTenantId,
            periods.current.start,
            periods.current.end
        ),
        aggregateUsageWindow(
            TenantUsage,
            safeTenantId,
            periods.previous.start,
            periods.previous.end
        )
    ]);

    return {
        tenantId: safeTenantId,
        metric: USAGE_METRICS.API_REQUESTS,
        periodSource: periods.periodSource,
        periodStrategy: periods.periodStrategy,
        ...(periods.periodIssue ? { periodIssue: periods.periodIssue } : {}),
        isProvisionalPeriod: periods.isProvisionalPeriod,
        usageStatusPolicy: "includes_all_valid_persisted_batches_pending_failed_sync_confirmation",
        currentPeriod: {
            start: periods.current.start.toISOString(),
            end: periods.current.end.toISOString(),
            ...periods.current.alignment,
            quantity: currentSummary.quantity,
            daysWithUsage: currentSummary.daysWithUsage,
            bySyncStatus: currentSummary.bySyncStatus,
            lastRecordedAt: currentSummary.lastRecordedAt
        },
        previousPeriod: {
            start: periods.previous.start.toISOString(),
            end: periods.previous.end.toISOString(),
            ...periods.previous.alignment,
            quantity: previousSummary.quantity,
            daysWithUsage: previousSummary.daysWithUsage,
            bySyncStatus: previousSummary.bySyncStatus,
            lastRecordedAt: previousSummary.lastRecordedAt
        }
    };
}

/**
 * Validates `from`/`to` UTC date bounds and resolves daily usage history for
 * a single verified tenant using a MongoDB `$match` + `$group` pipeline.
 */
async function getUsageHistory(tenantId, query = {}, options = {}) {
    const safeTenantId = assertValidTenantId(tenantId);
    const now = options.now instanceof Date ? options.now : new Date();
    const todayStart = getUtcTodayStart(now);

    const toDate = query.to !== undefined
        ? parseUtcDateString(query.to, "to")
        : todayStart;
    const fromDate = query.from !== undefined
        ? parseUtcDateString(query.from, "from")
        : new Date(toDate.getTime() - (DEFAULT_HISTORY_DAYS - 1) * DAY_IN_MS);

    if (fromDate.getTime() > toDate.getTime()) {
        throw createUsageQueryError(
            400,
            "BILLING_INVALID_DATE_RANGE",
            "`from` date must be on or before `to` date"
        );
    }

    const totalDaysRequested =
        Math.floor((toDate.getTime() - fromDate.getTime()) / DAY_IN_MS) + 1;

    if (totalDaysRequested > MAX_HISTORY_DAYS) {
        throw createUsageQueryError(
            400,
            "BILLING_INVALID_DATE_RANGE",
            `Date range cannot exceed ${MAX_HISTORY_DAYS} days`
        );
    }

    const exclusiveEndDate = new Date(toDate.getTime() + DAY_IN_MS);
    const masterConnection = options.masterConnection || mongoose.connection;
    const TenantUsage = getTenantUsageModel(masterConnection);

    const pipeline = [
        {
            $match: {
                tenantId: safeTenantId,
                metric: USAGE_METRICS.API_REQUESTS,
                periodStart: {
                    $gte: fromDate,
                    $lt: exclusiveEndDate
                }
            }
        },
        {
            $group: {
                _id: {
                    $dateToString: {
                        format: "%Y-%m-%d",
                        date: "$periodStart",
                        timezone: "UTC"
                    }
                },
                quantity: { $sum: "$quantity" },
                syncStatuses: { $addToSet: "$syncStatus" },
                lastRecordedAt: { $max: "$updatedAt" }
            }
        },
        {
            $sort: { _id: 1 }
        }
    ];

    const rawRows = await TenantUsage.aggregate(pipeline);
    const byDate = new Map();

    for (const row of Array.isArray(rawRows) ? rawRows : []) {
        if (!row || typeof row._id !== "string") {
            continue;
        }
        byDate.set(row._id, {
            quantity: Number(row.quantity || 0),
            syncStatuses: Array.isArray(row.syncStatuses) ? row.syncStatuses : [],
            lastRecordedAt: row.lastRecordedAt
                ? new Date(row.lastRecordedAt).toISOString()
                : null
        });
    }

    const includeZeroDays = query.includeZeroDays !== false;
    const days = [];
    let totalQuantity = 0;

    for (let index = 0; index < totalDaysRequested; index += 1) {
        const dayStart = new Date(fromDate.getTime() + index * DAY_IN_MS);
        const dateKey = formatUtcDateString(dayStart);
        const matched = byDate.get(dateKey);

        if (matched) {
            totalQuantity += matched.quantity;
            days.push({
                date: dateKey,
                quantity: matched.quantity,
                syncStatuses: matched.syncStatuses,
                lastRecordedAt: matched.lastRecordedAt
            });
        } else if (includeZeroDays) {
            days.push({
                date: dateKey,
                quantity: 0,
                syncStatuses: [],
                lastRecordedAt: null
            });
        }
    }

    return {
        tenantId: safeTenantId,
        metric: USAGE_METRICS.API_REQUESTS,
        from: formatUtcDateString(fromDate),
        to: formatUtcDateString(toDate),
        includeZeroDays,
        requestedDayCount: totalDaysRequested,
        dayCount: days.length,
        totalQuantity,
        days
    };
}

module.exports = {
    MAX_HISTORY_DAYS,
    DEFAULT_HISTORY_DAYS,
    parseUtcDateString,
    addUtcMonthsClamped,
    resolveCurrentAndPreviousPeriods,
    getCurrentAndPreviousUsage,
    getUsageHistory
};
