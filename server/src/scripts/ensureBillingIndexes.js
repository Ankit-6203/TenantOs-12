const mongoose = require("mongoose");
const assert = require("node:assert/strict");

const connectMasterDatabase = require("../config/database");

const TenantUsageSchema = require("../models/TenantUsage");
const TenantBillingSchema = require("../models/TenantBilling");
const UsageSyncLogSchema = require("../models/UsageSyncLog");

const apply = process.argv.includes("--apply");

const definitions = [
    {
        name: "tenant_usage",
        schema: TenantUsageSchema
    },
    {
        name: "tenant_billing",
        schema: TenantBillingSchema
    },
    {
        name: "usage_sync_logs",
        schema: UsageSyncLogSchema
    }
];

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

async function checkDuplicates(collection, keys, options) {
    if (!options.unique) return;

    const pipeline = [];

    if (options.partialFilterExpression) {
        pipeline.push({
            $match: options.partialFilterExpression
        });
    }

    const groupKey = {};

    for (const field of Object.keys(keys)) {
        groupKey[field.replace(/\./g, "_")] = {
            $ifNull: [`$${field}`, null]
        };
    }

    pipeline.push(
        {
            $group: {
                _id: groupKey,
                count: { $sum: 1 }
            }
        },
        {
            $match: {
                count: { $gt: 1 }
            }
        },
        { $limit: 1 }
    );

    const duplicates = await collection
        .aggregate(pipeline)
        .toArray();

    if (duplicates.length > 0) {
        throw new Error(
            `Duplicate records detected for ${options.name}`
        );
    }

    console.log("PASS: Duplicate check:", options.name);
}

async function inspectCollection(db, definition) {
    const { name, schema } = definition;

    console.log(`\n===== ${name} =====`);

    const collections = await db.listCollections(
        { name },
        { nameOnly: true }
    ).toArray();

    const exists = collections.length > 0;
    const collection = db.collection(name);
    const expected = schema.indexes();
    const missing = [];

    let existing = [];

    console.log("Collection exists:", exists);

    if (exists) {
        console.log(
            "Existing records:",
            await collection.countDocuments()
        );

        existing = await collection.indexes();
    }

    for (const [keys, options] of expected) {
        if (exists) {
            await checkDuplicates(
                collection,
                keys,
                options
            );
        }

        const actual = existing.find(
            index => index.name === options.name
        );

        if (actual) {
            verifyIndex(actual, keys, options);

            console.log("PRESERVE:", options.name);
        } else {
            missing.push([keys, options]);

            console.log("MISSING:", options.name);
        }
    }

    console.log("Expected indexes:", expected.length);
    console.log("Missing indexes:", missing.length);

    return {
        collection,
        name,
        expected,
        missing
    };
}

async function main() {
    try {
        console.log(
            "\nBilling index deployment:",
            apply ? "APPLY MODE" : "READ-ONLY MODE"
        );

        const connection = await connectMasterDatabase();

        if (
            connection.readyState !== 1 ||
            connection.name !== "tenantos_master"
        ) {
            throw new Error(
                "Active master database connection required"
            );
        }

        const plans = [];

        // Complete all preflight checks before creating indexes.
        for (const definition of definitions) {
            plans.push(
                await inspectCollection(
                    connection.db,
                    definition
                )
            );
        }

        const totalExpected = plans.reduce(
            (sum, plan) => sum + plan.expected.length,
            0
        );

        const totalMissing = plans.reduce(
            (sum, plan) => sum + plan.missing.length,
            0
        );

        console.log("\n===== SUMMARY =====");
        console.log("Collections:", plans.length);
        console.log("Expected indexes:", totalExpected);
        console.log("Missing indexes:", totalMissing);

        if (!apply) {
            console.log(
                "Read-only inspection completed successfully."
            );

            return;
        }

        for (const plan of plans) {
            for (const [keys, options] of plan.missing) {
                await plan.collection.createIndex(
                    keys,
                    options
                );

                console.log("CREATED:", options.name);
            }

            const deployed = await plan.collection.indexes();

            for (const [keys, options] of plan.expected) {
                const actual = deployed.find(
                    index => index.name === options.name
                );

                assert.ok(
                    actual,
                    `Missing index: ${options.name}`
                );

                verifyIndex(actual, keys, options);

                console.log("VERIFIED:", options.name);
            }
        }

        console.log("\nDeployment completed successfully.");
        console.log("Verified indexes:", totalExpected);

    } catch (error) {
        console.error(
            "Index operation stopped:",
            error.message
        );

        process.exitCode = 1;

    } finally {
        await mongoose.disconnect();
    }
}

main();