const { randomUUID } = require('node:crypto');
const { assertMasterDatabaseConnection, getTenantBillingModel } = require('../utils/billingModels');
const schema = require('../models/StripeWebhookEvent');
const LEASE_MS = 300000;
const MAX_ATTEMPTS = 5;
const TYPES = new Set(['checkout.session.completed','customer.subscription.created','customer.subscription.updated','customer.subscription.deleted','invoice.paid','invoice.payment_failed']);
const fail = (code, message) => Object.assign(new Error(message), {code});
function getStripeWebhookEventModel(connection) {
    assertMasterDatabaseConnection(connection);
    return connection.models.StripeWebhookEvent || connection.model('StripeWebhookEvent', schema);
}
function eventId(value) {
    if (typeof value !== 'string' || !/^evt_[A-Za-z0-9_-]{3,128}$/.test(value)) throw fail('INVALID_EVENT','Invalid event ID');
    return value;
}
function date(value) {
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) throw fail('INVALID_EVENT','Valid Date required');
    return value;
}
async function assertWebhookIndexes(connection) {
    const indexes = await getStripeWebhookEventModel(connection).collection.indexes();
    if (!indexes.some(i => i.unique === true && !i.partialFilterExpression && !i.sparse && Object.keys(i.key).length === 1 && i.key.eventId === 1)) throw fail('INDEX_REQUIRED','Unique webhook event index required');
}
async function claimWebhookEvent(connection, {eventId: id, eventType, eventCreated}) {
    eventId(id); date(eventCreated);
    if (!TYPES.has(eventType)) throw fail('INVALID_EVENT','Unsupported event type');
    const Event = getStripeWebhookEventModel(connection);
    await assertWebhookIndexes(connection);
    const now = new Date();
    const claimToken = randomUUID();
    const leaseExpiresAt = new Date(now.getTime()+LEASE_MS);
    try {
        const doc = await Event.create({eventId:id,eventType,eventCreated,status:'processing',claimToken,leaseExpiresAt,attemptCount:1});
        return {claimed:true,claimToken,leaseExpiresAt,attemptCount:doc.attemptCount};
    } catch (error) { if (error.code !== 11000) throw error; }
    const existing = await Event.findOne({eventId:id}).lean();
    if (!existing || existing.eventType !== eventType || existing.eventCreated.getTime() !== eventCreated.getTime()) throw fail('EVENT_CONFLICT','Event metadata conflict');
    const claimed = await Event.findOneAndUpdate({eventId:id,attemptCount:{$lt:MAX_ATTEMPTS},$or:[{status:'processing',leaseExpiresAt:{$lte:now}},{status:'failed',nextRetryAt:{$ne:null,$lte:now}}]},{$set:{status:'processing',claimToken,leaseExpiresAt},$unset:{nextRetryAt:1,errorCode:1,completedAt:1},$inc:{attemptCount:1}},{returnDocument:'after'}).lean();
    if (claimed) return {claimed:true,claimToken,leaseExpiresAt,attemptCount:claimed.attemptCount};
    const current = await Event.findOne({eventId:id}).lean();
    return {claimed:false,reason:current.status==='success'?'ALREADY_PROCESSED':current.status==='failed'&&!current.nextRetryAt?'TERMINAL_FAILURE':current.attemptCount>=MAX_ATTEMPTS?'ATTEMPTS_EXHAUSTED':'BUSY_OR_NOT_DUE'};
}
async function findTenantBillingByStripeCustomerId(connection,{stripeCustomerId}) {
    if (typeof stripeCustomerId !== 'string'||!/^cus_[A-Za-z0-9_-]{3,128}$/.test(stripeCustomerId)) throw fail('INVALID_CUSTOMER','Invalid Stripe customer');
    return getTenantBillingModel(connection).findOne({stripeCustomerId}).lean();
}
const BILLING_FIELDS = ['stripeSubscriptionId','stripePriceId','planName','subscriptionStatus','billingPeriodStart','billingPeriodEnd','billingInterval','billingIntervalCount','billingCycleAnchorDay'];
// Require a fresh subscription snapshot and the billing row revision read BEFORE retrieval.
// This compare-and-set prevents a concurrent webhook from overwriting a newer write.
async function markWebhookSucceeded(connection,{eventId:id,claimToken,billingUpdate}) {
    eventId(id);
    if (typeof claimToken !== 'string'||!claimToken) throw fail('INVALID_CLAIM','Claim token required');
    const Event = getStripeWebhookEventModel(connection);
    const Billing = getTenantBillingModel(connection);
    return connection.transaction(async session => {
        const now = new Date();
        const event = await Event.findOne({eventId:id,status:'processing',claimToken,leaseExpiresAt:{$gt:now}}).session(session).lean();
        if (!event) return {updated:false,reason:'STALE_CLAIM'};
        let billing = null;
        if (billingUpdate) {
            const {tenantId,stripeCustomerId,expectedUpdatedAt,fields} = billingUpdate;
            date(expectedUpdatedAt);
            if(typeof tenantId !== 'string'||!/^[-A-Za-z0-9_]{1,128}$/.test(tenantId)||typeof stripeCustomerId!=='string'||!/^cus_[A-Za-z0-9_-]{3,128}$/.test(stripeCustomerId)||!fields||Object.keys(fields).some(k=>!BILLING_FIELDS.includes(k))) throw fail('INVALID_BILLING_UPDATE','Invalid billing update');
            const doc = await Billing.findOne({tenantId,stripeCustomerId}).session(session);
            if(!doc) throw fail('MAPPING_CONFLICT','Existing verified customer mapping required');
            if(!Object.hasOwn(fields,'subscriptionStatus')||!Object.hasOwn(fields,'stripeSubscriptionId')||!Object.hasOwn(fields,'billingPeriodStart')||!Object.hasOwn(fields,'billingPeriodEnd')) throw fail('INVALID_BILLING_UPDATE','Complete subscription snapshot required');
            if(doc.updatedAt.getTime()!==expectedUpdatedAt.getTime()) throw fail('STALE_BILLING_SNAPSHOT','Retrieve fresh subscription before retrying');
            // Do not replace a different live subscription automatically.
            if(doc.stripeSubscriptionId && fields.stripeSubscriptionId && doc.stripeSubscriptionId!==fields.stripeSubscriptionId && !['none','canceled','incomplete_expired'].includes(doc.subscriptionStatus)) throw fail('MAPPING_CONFLICT','Different live subscription');
            doc.set(fields);
            await doc.validate();
            // Force a monotonically increasing revision even within one millisecond.
            doc.updatedAt = new Date(Math.max(now.getTime(),doc.updatedAt.getTime()+1));
            await doc.save({session,timestamps:false});
            billing = doc.toObject();
        }
        const result = await Event.updateOne({eventId:id,status:'processing',claimToken},{$set:{status:'success',completedAt:now},$unset:{claimToken:1,leaseExpiresAt:1,nextRetryAt:1,errorCode:1}},{session});
        if(result.modifiedCount!==1) throw fail('STALE_CLAIM','Claim changed');
        return {updated:true,status:'success',billing};
    });
}
async function markWebhookFailed(connection,{eventId:id,claimToken,errorCode='PROCESSING_FAILED',retryable=true}) {
    eventId(id);
    if(typeof claimToken!=='string'||!claimToken||!['PROCESSING_FAILED','MAPPING_CONFLICT','LEASE_EXPIRED','INVALID_EVENT'].includes(errorCode)||typeof retryable!=='boolean') throw fail('INVALID_EVENT','Invalid failure parameters');
    const Event = getStripeWebhookEventModel(connection);
    const now = new Date();
    const filter={eventId:id,status:'processing',claimToken,leaseExpiresAt:{$gt:now}};
    const doc=await Event.findOne(filter).lean();
    if(!doc) return {updated:false,reason:'STALE_CLAIM'};
    const nextRetryAt=retryable&&doc.attemptCount<MAX_ATTEMPTS?new Date(now.getTime()+60000*2**(doc.attemptCount-1)):null;
    const result=await Event.updateOne(filter,{$set:{status:'failed',errorCode,nextRetryAt},$unset:{claimToken:1,leaseExpiresAt:1}});
    return result.modifiedCount===1?{updated:true,status:'failed',nextRetryAt}:{updated:false,reason:'STALE_CLAIM'};
}
async function recoverExpiredWebhookClaims(connection,{limit=100,eventId: id}={}) {
    if(!Number.isSafeInteger(limit)||limit<1||limit>500) throw fail('INVALID_LIMIT','Limit must be 1–500');
    const Event=getStripeWebhookEventModel(connection);
    const now=new Date();
    const filter={status:'processing',leaseExpiresAt:{$lte:now}};
    if(id!==undefined) filter.eventId=eventId(id);
    const docs=await Event.find(filter).limit(limit).lean();
    let recovered=0;
    for(const doc of docs){const r=await Event.updateOne({_id:doc._id,status:'processing',claimToken:doc.claimToken,leaseExpiresAt:{$lte:now}},{$set:{status:'failed',errorCode:'LEASE_EXPIRED',nextRetryAt:doc.attemptCount<MAX_ATTEMPTS?now:null},$unset:{claimToken:1,leaseExpiresAt:1}});recovered+=r.modifiedCount;}
    return {inspected:docs.length,recovered};
}
module.exports={getStripeWebhookEventModel,assertWebhookIndexes,claimWebhookEvent,findTenantBillingByStripeCustomerId,markWebhookSucceeded,markWebhookFailed,recoverExpiredWebhookClaims,LEASE_MS,MAX_ATTEMPTS};
