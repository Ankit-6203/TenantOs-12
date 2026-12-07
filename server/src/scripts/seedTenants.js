const mongoose = require("mongoose");
const connectDatabase = require("../config/database");
const Tenant = require("../models/Tenant");

const tenants = [
    {
        tenantId: "tenant_acme",
        companyName: "Acme Corporation",
        subdomain: "acme",
        databaseName: "tenantos_acme",
        status: "active",

        branding: {
            logo: null,
            primaryColor: "#2563EB",
            secondaryColor: "#F8FAFC"
        }
    },

    {
        tenantId: "tenant_globex",
        companyName: "Globex Corporation",
        subdomain: "globex",
        databaseName: "tenantos_globex",
        status: "active",

        branding: {
            logo: null,
            primaryColor: "#7C3AED",
            secondaryColor: "#F5F3FF"
        }
    }
];

async function seedTenants() {
    try {
        await connectDatabase();

        // Ensure database indexes are created
        await Tenant.init();

        for (const tenant of tenants) {

            const existingTenant = await Tenant.findOne({
                tenantId: tenant.tenantId
            });

            if (existingTenant) {
                console.log(
                    `${tenant.companyName} already exists`
                );
                continue;
            }

            await Tenant.create(tenant);

            console.log(
                `${tenant.companyName} created successfully`
            );
        }

        console.log("Tenant seeding completed!");

    } catch (error) {
        console.error("Seeding failed:", error.message);
        process.exitCode = 1;

    } finally {
        await mongoose.disconnect();
    }
}

seedTenants();