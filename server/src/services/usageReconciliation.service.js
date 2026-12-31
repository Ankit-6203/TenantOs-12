const {randomUUID}=require('node:crypto');
const {getBillingModels}=require('../utils/billingModels');
const {generateIdempotencyKey}=require('./usageSyncStore.service');
// Internal administrative helper, never expose as a public API. Caller must independently verify acceptance of the exact frozen payload with Stripe before calling.
async function reconcileAcceptedUsage(connection,{usageRecordId,acceptedIdentifier}){
    const expected=generateIdempotencyKey(usageRecordId);
    if(acceptedIdentifier!==expected)throw Object.assign(new Error('Accepted identifier mismatch'),{code:'IDENTIFIER_CONFLICT'});
    const {TenantUsage,UsageSyncLog}=getBillingModels(connection);
    return connection.transaction(async session=>{
        const usage=await TenantUsage.findOne({_id:usageRecordId,syncStatus:'failed',failureType:'uncertain',idempotencyKey:expected}).session(session);
        if(!usage)return {updated:false,reason:'NOT_UNCERTAIN'};
        const last=await UsageSyncLog.findOne({usageRecordId:usage._id,tenantId:usage.tenantId,attemptCount:usage.attemptCount,status:'failed',failureType:'uncertain',idempotencyKey:expected}).session(session).lean();
        if(!last||last.quantity!==usage.quantity)throw Object.assign(new Error('Uncertain attempt mismatch'),{code:'SYNC_LOG_CONFLICT'});
        const now=new Date();
        // Record reconciliation as a separate successful audit entry; no Stripe submission.
        const attemptCount=usage.attemptCount+1;
        await UsageSyncLog.create([{tenantId:usage.tenantId,usageRecordId:usage._id,metric:usage.metric,quantity:usage.quantity,periodStart:usage.periodStart,periodEnd:usage.periodEnd,status:'success',attemptCount,idempotencyKey:expected,claimToken:randomUUID(),stripeEventId:expected,attemptedAt:now,completedAt:now}],{session});
        usage.attemptCount=attemptCount;usage.syncStatus='synced';usage.stripeEventId=expected;usage.syncedAt=now;usage.failureType=undefined;usage.lastErrorCode=undefined;usage.nextRetryAt=null;usage.claimToken=null;usage.workerId=null;usage.leaseExpiresAt=null;
        await usage.save({session});
        return {updated:true,syncStatus:'synced',idempotencyKey:expected,attemptCount};
    });
}
module.exports={reconcileAcceptedUsage};
