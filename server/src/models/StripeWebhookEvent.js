const mongoose = require('mongoose');
const schema = new mongoose.Schema({
    eventId: { type: String, required: true, immutable: true, match: /^evt_[A-Za-z0-9_-]{3,128}$/ },
    eventType: { type: String, required: true, immutable: true, maxlength: 100 },
    eventCreated: { type: Date, required: true, immutable: true },
    status: { type: String, enum: ['processing', 'success', 'failed'], required: true },
    claimToken: String,
    leaseExpiresAt: Date,
    attemptCount: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
    nextRetryAt: Date,
    errorCode: { type: String, enum: ['PROCESSING_FAILED', 'MAPPING_CONFLICT', 'LEASE_EXPIRED', 'INVALID_EVENT'] },
    completedAt: Date
}, { collection: 'stripe_webhook_events', timestamps: true, strict: 'throw', autoIndex: false, autoCreate: false });
schema.index({eventId:1}, {unique:true,name:'unique_stripe_webhook_event'});
schema.index({status:1,leaseExpiresAt:1}, {name:'webhook_expired_claims'});
schema.index({status:1,nextRetryAt:1}, {name:'webhook_retry_queue'});
module.exports = schema;
