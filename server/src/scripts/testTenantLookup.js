
const mongoose = require("mongoose");

const connectMasterDatabase = require("../config/database");

require("../models/Tenant");

const {
    findTenantBySubdomain
} = require("../services/tenant.service");

const testTenantLookup = async () => {
    try {
        console.log("\nStarting Tenant Lookup Test...\n");

        // Connect to master database
        await connectMasterDatabase();

        const subdomains = ["acme", "globex"];

        let allFound = true;

        for (const subdomain of subdomains) {
            console.log(`Searching for: ${subdomain}`);

            const tenant = await findTenantBySubdomain(
                subdomain
            );

            if (!tenant) {
                console.log(
                    `Tenant '${subdomain}' not found.\n`
                );

                allFound = false;
                continue;
            }

            console.log("Tenant found successfully!");

            console.log({
                tenantId: tenant.tenantId,
                companyName: tenant.companyName,
                subdomain: tenant.subdomain,
                databaseName: tenant.databaseName,
                status: tenant.status
            });

            console.log("--------------------------------\n");
        }

        if (!allFound) {
            throw new Error(
                "One or more sample tenants could not be retrieved"
            );
        }

        console.log(
            "SUCCESS: Both sample tenants were retrieved."
        );

    } catch (error) {
        console.error(
            "Tenant lookup test failed:",
            error.message
        );

        process.exitCode = 1;

    } finally {
        await mongoose.disconnect();

        console.log(
            "Master database connection closed."
        );
    }
};

testTenantLookup();
