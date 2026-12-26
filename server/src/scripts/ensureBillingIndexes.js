const mongoose = require("mongoose");
const assert = require("node:assert/strict");

const connectMasterDatabase = require("../config/database");

const {
    getTenantUsageModel
} = require("../utils/billingModels");

const TenantUsageSchema = require("../models/TenantUsage");

const COLLECTION_NAME = "tenant_usage";

const apply = process.argv.includes("--apply");

function verifyIndex(actual, keys, options) {
    assert.deepEqual(
        Object.entries(actual.key),
        Object.entries(keys),
        `Incorrect index keys: ${options.name}`
    );

    assert.equal(
        Boolean(actual.unique),
        Boolean(options.unique),
        `Incorrect uniqueness: ${options.name}`
    );

    assert.deepEqual(
        actual.partialFilterExpression || null,
        options.partialFilterExpression || null,
        `Incorrect partial filter: ${options.name}`
    );

    assert.equal(
        Boolean(actual.sparse),
        Boolean(options.sparse),
        `Incorrect sparse option: ${options.name}`
    );

    assert.equal(
        actual.expireAfterSeconds,
        options.expireAfterSeconds,
        `Incorrect TTL option: ${options.name}`
    );
}

async function checkDuplicates(collection) {
    const duplicateBatches = await collection.aggregate([
        {
            $group: {
                _id: {
                    tenantId: "$tenantId",
                    metric: "$metric",
                    periodStart: "$periodStart",
                    periodEnd: "$periodEnd"
                },
                count: { $sum: 1 }
            }
        },
        {
            $match: {
                count: { $gt: 1 }
            }
        },
        { $limit: 1 }
    ]).toArray();

    if (duplicateBatches.length > 0) {
        throw new Error(
            "Duplicate usage batches detected. Deployment stopped."
        );
    }

    const duplicateStripeEvents = await collection.aggregate([
        {
            $match: {
                stripeEventId: { $type: "string" }
            }
        },
        {
            $group: {
                _id: "$stripeEventId",
                count: { $sum: 1 }
            }
        },
        {
            $match: {
                count: { $gt: 1 }
            }
        },
        { $limit: 1 }
    ]).toArray();

    if (duplicateStripeEvents.length > 0) {
        throw new Error(
            "Duplicate Stripe event references detected."
        );
    }

    console.log("PASS: Duplicate preflight checks");
}

async function main() {
    try {
        console.log(
            "\nBilling index deployment:",
            apply ? "APPLY MODE" : "READ-ONLY MODE"
        );

        const connection = await connectMasterDatabase();

        if (connection.name !== "tenantos_master") {
            throw new Error("Incorrect database connection");
        }

        const TenantUsage = getTenantUsageModel(connection);

        const collections = await connection.db
            .listCollections(
                { name: COLLECTION_NAME },
                { nameOnly: true }
            )
            .toArray();

        const exists = collections.length > 0;

        console.log(
            "Collection exists:",
            exists
        );

        let existingIndexes = [];

        if (exists) {
            const collection =
                connection.db.collection(COLLECTION_NAME);

            console.log(
                "Existing records:",
                await collection.countDocuments()
            );

            await checkDuplicates(collection);

            existingIndexes = await collection.indexes();
        }

        const expectedIndexes = TenantUsageSchema.indexes();

        const missingIndexes = [];

        for (const [keys, options] of expectedIndexes) {
            const existing = existingIndexes.find(
                index => index.name === options.name
            );

            if (existing) {
                verifyIndex(existing, keys, options);

                console.log(
                    "PRESERVE:",
                    options.name
                );
            } else {
                missingIndexes.push([keys, options]);

                console.log(
                    "CREATE:",
                    options.name
                );
            }
        }

        console.log(
            "\nMissing indexes:",
            missingIndexes.length
        );

        if (!apply) {
            console.log(
                "Read-only inspection completed."
            );

            console.log(
                "Run with --apply to deploy indexes."
            );

            return;
        }

        for (const [keys, options] of missingIndexes) {
            await TenantUsage.collection.createIndex(
                keys,
                options
            );

            console.log(
                "CREATED:",
                options.name
            );
        }

        const deployedIndexes = await connection.db
            .collection(COLLECTION_NAME)
            .indexes();

        for (const [keys, options] of expectedIndexes) {
            const actual = deployedIndexes.find(
                index => index.name === options.name
            );

            assert.ok(
                actual,
                `Missing index: ${options.name}`
            );

            verifyIndex(actual, keys, options);

            console.log(
                "PASS:",
                options.name
            );
        }

        console.log("\nDeployment completed successfully");

        console.log(
            "Verified application indexes:",
            expectedIndexes.length
        );

        console.log(
            "Total MongoDB indexes:",
            deployedIndexes.length
        );

    } catch (error) {
        console.error(
            "\nDeployment stopped:",
            error.message
        );

        process.exitCode = 1;

    } finally {
        await mongoose.disconnect();
    }
}

main();