const mongoose = require("mongoose");
const { VALID_USAGE_METRICS, SYNC_LOG_STATUSES, SYNC_FAILURE_TYPES, DAY_IN_MS } = require("../constants/billing");
const positiveInteger = v => Number.isSafeInteger(v) && v > 0;
const immutableText = { type: String, required: true, trim: true, immutable: true };
const schema = new mongoose.Schema({
    tenantId: { ...immutableText, match: /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/ },
    usageRecordId: { type: mongoose.Schema.Types.ObjectId, ref: "TenantUsage", required: true, immutable: true },
    metric: { ...immutableText, enum: VALID_USAGE_METRICS },
    quantity: { type: Number, required: true, immutable: true, validate: positiveInteger },
    periodStart: { type: Date, required: true, immutable: true },
    periodEnd: { type: Date, required: true, immutable: true },
    status: { type: String, required: true, enum: SYNC_LOG_STATUSES, default: "processing" },
    attemptCount: { type: Number, required: true, immutable: true, validate: positiveInteger },
    idempotencyKey: {
        ...immutableText,
        maxlength: 100,
        match: /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/
    },
    claimToken: { ...immutableText, maxlength: 128 },
    stripeEventId: { type: String, trim: true, minlength: 1, default: undefined },
    failureType: { type: String, enum: SYNC_FAILURE_TYPES, default: undefined },
    errorCode: { type: String, enum: ["NETWORK_ERROR", "RATE_LIMIT", "PROVIDER_ERROR", "INVALID_CONFIGURATION", "DATABASE_ERROR", "LEASE_EXPIRED", "UNKNOWN_OUTCOME"], default: undefined },
    errorMessage: { type: String, enum: ["Network error", "Stripe rate limit exceeded", "Stripe request failed", "Invalid billing configuration", "Database operation failed", "Processing lease expired", "Unknown synchronization outcome"], default: undefined },
    attemptedAt: { type: Date, required: true, immutable: true, default: Date.now },
    completedAt: { type: Date, default: null }
}, { collection: "usage_sync_logs", timestamps: true, strict: "throw", autoIndex: false, autoCreate: false });
schema.pre("validate", function () {
    const start = this.periodStart, end = this.periodEnd;
    if (start && end && (start.getTime() % DAY_IN_MS !== 0 || end.getTime() - start.getTime() !== DAY_IN_MS)) {
        this.invalidate("periodEnd", "Expected one UTC daily window");
    }
    if (this.status === "success" && (!this.completedAt || !this.stripeEventId)) {
        this.invalidate(!this.completedAt ? "completedAt" : "stripeEventId", "Successful attempt requires completion and event reference");
    }
    if (this.status === "failed" && (!this.failureType || !this.errorCode)) {
        this.invalidate(!this.failureType ? "failureType" : "errorCode", "Failure classification required");
    }
    if (this.status !== "success" && this.completedAt) this.invalidate("completedAt", "Successful completion only");
    if (this.status !== "failed" && (this.failureType || this.errorCode || this.errorMessage)) this.invalidate("failureType", "Failure details only on failed attempts");
    if (this.completedAt && this.attemptedAt && this.completedAt < this.attemptedAt) this.invalidate("completedAt", "Completion precedes attempt");
});
schema.index({ tenantId: 1, attemptedAt: -1 }, { name: "tenant_sync_history" });
schema.index({ usageRecordId: 1, attemptedAt: -1 }, { name: "usage_record_sync_history" });
schema.index({ usageRecordId: 1, attemptCount: 1 }, { unique: true, name: "unique_usage_sync_attempt" });
schema.index({ usageRecordId: 1 }, { unique: true, partialFilterExpression: { status: "success" }, name: "unique_successful_usage_sync" });
schema.index({ idempotencyKey: 1 }, { name: "usage_sync_idempotency_lookup" });
module.exports = schema;
