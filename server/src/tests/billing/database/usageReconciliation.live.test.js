const {test}=require('node:test');
const assert=require('node:assert/strict');
const mongoose=require('mongoose');
const {randomUUID}=require('node:crypto');
const connect=require('../../../config/database');
const {getBillingModels}=require('../../../utils/billingModels');
const sync=require('../../../services/usageSyncStore.service');
const {reconcileAcceptedUsage}=require('../../../services/usageReconciliation.service');
test('Verified acceptance reconciliation (simulated evidence, no Stripe call)',{skip:process.env.RUN_LIVE_BILLING_TESTS!=='1'},async()=>{
 const conn=await connect();
 const {TenantUsage,TenantBilling,UsageSyncLog}=getBillingModels(conn);
 const suffix=randomUUID().replace(/-/g,'');const tenantId='reconcile_test_'+suffix;
 const periodEnd=new Date();periodEnd.setUTCHours(0,0,0,0);const periodStart=new Date(periodEnd.getTime()-86400000);
 try{
  await TenantBilling.create({tenantId,stripeCustomerId:'cus_test_'+suffix,stripeSubscriptionId:'sub_test_'+suffix,subscriptionStatus:'active',billingPeriodStart:periodStart,billingPeriodEnd:new Date(periodEnd.getTime()+86400000)});
  const usage=await TenantUsage.create({tenantId,metric:'api_requests',quantity:3,periodStart,periodEnd});
  const c=await sync.claimUsageRecord(conn,{usageRecordId:usage._id,workerId:'reconciliation-test',meterEventName:'test_api_requests'});
  assert.equal(c.claimed,true);
  const f=await sync.markUsageFailed(conn,{usageRecordId:usage._id,claimToken:c.claimToken,failureType:'uncertain',errorCode:'UNKNOWN_OUTCOME'});assert.equal(f.reconciliationRequired,true);
  await assert.rejects(reconcileAcceptedUsage(conn,{usageRecordId:usage._id,acceptedIdentifier:'wrong'}),e=>e.code==='IDENTIFIER_CONFLICT');
  const results=await Promise.all([1,2].map(()=>reconcileAcceptedUsage(conn,{usageRecordId:usage._id,acceptedIdentifier:c.idempotencyKey})));
  assert.equal(results.filter(r=>r.updated).length,1);
  const current=await TenantUsage.findById(usage._id).lean();assert.equal(current.syncStatus,'synced');assert.equal(current.stripeEventId,c.idempotencyKey);
  assert.equal(await UsageSyncLog.countDocuments({usageRecordId:usage._id,status:'success'}),1);
  assert.equal(await UsageSyncLog.countDocuments({usageRecordId:usage._id,status:'failed'}),1);
  console.log('PASS: reconciliation preserves failed history and creates exactly one success record');
 }finally{try{await UsageSyncLog.deleteMany({tenantId});await TenantUsage.deleteMany({tenantId});await TenantBilling.deleteMany({tenantId});}finally{await mongoose.disconnect();}}
});
