const mongoose = require('mongoose');
const assert = require('node:assert/strict');
const connect = require('../config/database');
const schema = require('../models/StripeWebhookEvent');
const {assertMasterDatabaseConnection} = require('../utils/billingModels');
async function main(){
    const apply=process.argv.includes('--apply');
    const conn=assertMasterDatabaseConnection(await connect());
    const name=schema.options.collection;
    const col=conn.db.collection(name);
    const exists=await conn.db.listCollections({name},{nameOnly:true}).hasNext();
    if(exists){
        const duplicates=await col.aggregate([{$group:{_id:'$eventId',count:{$sum:1}}},{$match:{count:{$gt:1}}},{$limit:1}]).toArray();
        assert.equal(duplicates.length,0,'Duplicate webhook event IDs');
    }
    const existing=exists?await col.indexes():[];
    const missing=[];
    function verify(index,keys,opts){
        assert.deepEqual(Object.entries(index.key),Object.entries(keys));
        assert.equal(Boolean(index.unique),Boolean(opts.unique));
        assert.equal(Boolean(index.sparse),false);
        assert.equal(index.partialFilterExpression,undefined);
        assert.equal(index.expireAfterSeconds,undefined);
    }
    for(const [keys,opts] of schema.indexes()){
        const index=existing.find(i=>i.name===opts.name);
        if(index){verify(index,keys,opts);console.log('PRESERVE:',opts.name);}
        else{missing.push([keys,opts]);console.log('MISSING:',opts.name);}
    }
    console.log('Missing indexes:',missing.length);
    if(!apply)return;
    for(const [keys,opts] of missing) await col.createIndex(keys,opts);
    const deployed=await col.indexes();
    for(const [keys,opts] of schema.indexes())verify(deployed.find(i=>i.name===opts.name),keys,opts);
    console.log('Verified webhook indexes:',schema.indexes().length);
}
main().catch(e=>{console.error('Webhook index operation failed:',e.code||e.name);process.exitCode=1;}).finally(()=>mongoose.disconnect());
