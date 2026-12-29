const mongoose = require("mongoose");

const {
    USAGE_METRICS,
    USAGE_SYNC_STATUS,
    VALID_USAGE_METRICS,
    VALID_USAGE_SYNC_STATUSES,
    DAY_IN_MS
} = require("../constants/billing");

const tenantUsageSchema = new mongoose.Schema(
    {
        tenantId: {
            type: String,
            required: true,
            trim: true,
            immutable: true
        },

        metric: {
        type: String,
        required: true,
        enum: VALID_USAGE_METRICS,
        default: function () {
            if (this.isNew !== false) {
                return USAGE_METRICS.API_REQUESTS;
            }

            return undefined;
        },
        immutable: true
        },

        quantity: {
            type: Number,
            required: true,
            validate: {
                validator: (value) =>
                    Number.isSafeInteger(value) &&
                    value > 0,

                message:
                    "Quantity must be a positive safe integer"
            }
        },

        periodStart: {
            type: Date,
            required: true,
            immutable: true
        },

        periodEnd: {
            type: Date,
            required: true,
            immutable: true
        },

        syncStatus: {
            type: String,
            required: true,
            enum: VALID_USAGE_SYNC_STATUSES,
            default: USAGE_SYNC_STATUS.PENDING
        },

        attemptCount: {
            type: Number,
            default: 0,
            min: 0,
            validate: Number.isSafeInteger
        },

        idempotencyKey: {
            type: String,
            maxlength: 100,
            match: /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/,
            default: undefined
        },

        claimToken: {
            type: String,
            default: null
        },

        workerId: {
            type: String,
            default: null
        },

        leaseExpiresAt: {
            type: Date,
            default: null
        },

        finalizedAt: {
            type: Date,
            default: null
        },

        nextRetryAt: {
            type: Date,
            default: null
        },

        failureType: {
            type: String,
            enum: ["retryable", "permanent", "uncertain"],
            default: undefined
        },

        lastErrorCode: {
            type: String,
            enum: [
                "NETWORK_ERROR",
                "RATE_LIMIT",
                "PROVIDER_ERROR",
                "INVALID_CONFIGURATION",
                "DATABASE_ERROR",
                "LEASE_EXPIRED",
                "UNKNOWN_OUTCOME"
            ],
            default: undefined
        },

        syncCustomerId: {
            type: String,
            match: /^cus_[A-Za-z0-9_-]{3,128}$/,
            default: undefined
        },

        syncTimestamp: {
            type: Date,
            default: null
        },

        syncMeterEventName: {
            type: String,
            default: undefined
        },

        stripeEventId: {
            type: String,
            trim: true,
            default: undefined,
            minlength: 1
        },

        syncedAt: {
            type: Date,
            default: null
        }
    },
    {
        collection: "tenant_usage",
        timestamps: true,
        strict: "throw",
        autoIndex: false,
        autoCreate: false
    }
);

// Validate daily UTC aggregation windows.
tenantUsageSchema.pre("validate", function () {
    const start = this.periodStart;
    const end = this.periodEnd;

    if (
        start instanceof Date &&
        end instanceof Date &&
        Number.isFinite(start.getTime()) &&
        Number.isFinite(end.getTime())
    ) {
        const isMidnightUTC =
            start.getUTCHours() === 0 &&
            start.getUTCMinutes() === 0 &&
            start.getUTCSeconds() === 0 &&
            start.getUTCMilliseconds() === 0;

        if (!isMidnightUTC) {
            this.invalidate(
                "periodStart",
                "Period must start at midnight UTC"
            );
        }

        if (end.getTime() - start.getTime() !== DAY_IN_MS) {
            this.invalidate(
                "periodEnd",
                "Usage window must be exactly one UTC day"
            );
        }
    }

    if (
        this.syncStatus === USAGE_SYNC_STATUS.SYNCED &&
        !this.syncedAt
    ) {
        this.invalidate(
            "syncedAt",
            "Synced usage requires a synchronization timestamp"
        );
    }

    if (
        this.syncStatus !== USAGE_SYNC_STATUS.SYNCED &&
        this.syncedAt
    ) {
        this.invalidate(
            "syncedAt",
            "Only synced usage may have a synchronization timestamp"
        );
    }
});

// Prevent duplicate daily usage batches.
tenantUsageSchema.index(
    {
        tenantId: 1,
        metric: 1,
        periodStart: 1,
        periodEnd: 1
    },
    {
        unique: true,
        name: "unique_tenant_usage_window"
    }
);

// Optimize tenant-specific usage history.
tenantUsageSchema.index(
    {
        tenantId: 1,
        metric: 1,
        periodStart: -1
    },
    {
        name: "tenant_metric_usage_history"
    }
);

// Optimize synchronization queries.
tenantUsageSchema.index(
    {
        syncStatus: 1,
        periodStart: 1
    },
    {
        name: "usage_sync_queue"
    }
);

// Optimize tenant billing-period queries.
tenantUsageSchema.index(
    {
        tenantId: 1,
        periodStart: 1,
        periodEnd: 1
    },
    {
        name: "tenant_usage_period"
    }
);

// Prevent duplicate Stripe event references.
tenantUsageSchema.index(
    {
        stripeEventId: 1
    },
    {
        unique: true,
        partialFilterExpression: {
            stripeEventId: {
                $type: "string"
            }
        },
        name: "unique_stripe_usage_event"
    }
);

module.exports = tenantUsageSchema;