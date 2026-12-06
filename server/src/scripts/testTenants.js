const mongoose = require("mongoose");
const connectDatabase = require("../config/database");
const Tenant = require("../models/Tenant");

async function testTenants() {
    try {
        await connectDatabase();

        const acme = await Tenant.findOne({
            subdomain: "acme"
        });

        console.log("\nAcme Tenant:");
        console.log(acme);

        const globex = await Tenant.findOne({
            subdomain: "globex"
        });

        console.log("\nGlobex Tenant:");
        console.log(globex);

        const unknown = await Tenant.findOne({
            subdomain: "unknown"
        });

        console.log("\nUnknown Tenant:");
        console.log(unknown);

    } catch (error) {
        console.error("Test failed:", error.message);
        process.exitCode = 1;
    } finally {
        await mongoose.disconnect();
    }
}

testTenants();