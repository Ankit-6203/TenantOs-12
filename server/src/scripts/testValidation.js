const mongoose = require("mongoose");
const assert = require("node:assert/strict");
const connectDatabase = require("../config/database");
const Tenant = require("../models/Tenant");

async function testValidation() {
    let passed = 0;
    let failed = 0;

    const suffix = Date.now().toString();

    const sample = {
        tenantId: `test_${suffix}`,
        companyName: "Test Corporation",
        subdomain: `test-${suffix}`,
        databaseName: `tenantos_test_${suffix}`,
        status: "active"
    };

    async function test(name, action) {
        try {
            await action();
            console.log(`PASS: ${name}`);
            passed++;
        } catch (error) {
            console.log(`FAIL: ${name}`);
            console.log(error.message);
            failed++;
        }
    }

    try {
        await connectDatabase();
        await Tenant.init();

        // Test 1: Duplicate subdomain
        await test("Duplicate subdomain rejected", async () => {
            await assert.rejects(
                () => Tenant.create({
                    ...sample,
                    subdomain: "acme"
                }),
                { code: 11000 }
            );
        });

        // Test 2: Duplicate tenant ID
        await test("Duplicate tenant ID rejected", async () => {
            await assert.rejects(
                () => Tenant.create({
                    ...sample,
                    tenantId: "tenant_acme"
                }),
                { code: 11000 }
            );
        });

        // Test 3: Invalid status
        await test("Invalid status rejected", async () => {
            await assert.rejects(
                () => Tenant.create({
                    ...sample,
                    status: "invalid"
                }),
                { name: "ValidationError" }
            );
        });

        // Test 4: Empty company name
        await test("Empty company name rejected", async () => {
            await assert.rejects(
                () => Tenant.create({
                    ...sample,
                    companyName: ""
                }),
                { name: "ValidationError" }
            );
        });

        // Test 5: Invalid database name
        await test("Invalid database name rejected", async () => {
            await assert.rejects(
                () => Tenant.create({
                    ...sample,
                    databaseName: "wrong_database"
                }),
                { name: "ValidationError" }
            );
        });

        // Test 6: Invalid branding color
        await test("Invalid color rejected", async () => {
            await assert.rejects(
                () => Tenant.create({
                    ...sample,
                    branding: {
                        primaryColor: "invalid-color"
                    }
                }),
                { name: "ValidationError" }
            );
        });

        // Test 7: Lowercase subdomain
        await test("Subdomain normalized to lowercase", async () => {
            const tenant = new Tenant({
                ...sample,
                subdomain: "TESTCOMPANY"
            });

            assert.equal(tenant.subdomain, "testcompany");
        });

        // Test 8: Verify indexes
        await test("Unique indexes exist", async () => {
            const indexes = await Tenant.collection.indexes();

            for (const field of ["tenantId", "subdomain", "databaseName"]) {
                assert.ok(
                    indexes.some(index =>
                        index.key[field] === 1 && index.unique
                    )
                );
            }
        });

        console.log("\n--- TEST SUMMARY ---");
        console.log("Passed:", passed);
        console.log("Failed:", failed);

        if (failed > 0) process.exitCode = 1;

    } catch (error) {
        console.error("Testing failed:", error.message);
        process.exitCode = 1;

    } finally {
        if (mongoose.connection.readyState === 1) {
            await Tenant.deleteMany({
                databaseName: sample.databaseName
            });
        }

        await mongoose.disconnect();
    }
}

testValidation();