const mongoose = require("mongoose");
const { SUBSCRIPTION_STATUSES } = require("../constants/billing");

const optionalId = prefix => ({
    type: String, trim: true, default: undefined,
    match: new RegExp(`^${prefix}_[A-Za-z0-9_-]{3,128}$`)
});
const positiveInteger = v => Number.isSafeInteger(v) && v > 0;
const schema = new mongoose.Schema({
    tenantId: { type: String, required: true, trim: true, immutable: true,
        match: /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/ },
    stripeCustomerId: optionalId("cus"),
    stripeSubscriptionId: optionalId("sub"),
    stripePriceId: optionalId("price"),
    planName: { type: String, trim: true, maxlength: 100, default: null },
    subscriptionStatus: { type: String, required: true, enum: SUBSCRIPTION_STATUSES, default: "none" },
    billingPeriodStart: { type: Date, default: null },
    billingPeriodEnd: { type: Date, default: null },
    billingInterval: { type: String, enum: ["day", "week", "month", "year"], default: undefined },
    billingIntervalCount: { type: Number, validate: positiveInteger, default: undefined },
    billingCycleAnchorDay: { type: Number, min: 1, max: 31, validate: Number.isInteger, default: undefined }
}, { collection: "tenant_billing", timestamps: true, strict: "throw", autoIndex: false, autoCreate: false });

schema.pre("validate", function () {
    const start = this.billingPeriodStart, end = this.billingPeriodEnd;
    if (Boolean(start) !== Boolean(end) || (start && end && start >= end)) {
        this.invalidate("billingPeriodEnd", "Billing period requires an ordered pair of dates");
    }
    if (this.stripeSubscriptionId && !this.stripeCustomerId) {
        this.invalidate("stripeCustomerId", "Subscription requires customer mapping");
    }
    if (["active", "trialing"].includes(this.subscriptionStatus)) {
        if (!this.stripeCustomerId) this.invalidate("stripeCustomerId", "Customer required");
        if (!this.stripeSubscriptionId) this.invalidate("stripeSubscriptionId", "Subscription required");
        if (!start || !end) this.invalidate("billingPeriodEnd", "Billing period required");
    }
});
schema.index({ tenantId: 1 }, { unique: true, name: "unique_tenant_billing" });
for (const [field, name] of [["stripeCustomerId", "unique_stripe_customer"], ["stripeSubscriptionId", "unique_stripe_subscription"]]) {
    schema.index({ [field]: 1 }, { name, unique: true, partialFilterExpression: { [field]: { $type: "string" } } });
}
module.exports = schema;
