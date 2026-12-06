const mongoose = require("mongoose");
const assert = require("node:assert/strict");
const env = require("../config/env");
const connectDatabase = require("../config/database");

async function testConnectionFailure() {

    const originalURI = env.MASTER_DATABASE_URI;

    try {
        env.MASTER_DATABASE_URI =
            "mongodb://127.0.0.1:1/tenantos_master";

        await assert.rejects(
            () => connectDatabase(),
            { name: "MongooseServerSelectionError" }
        );

        console.log(
            "PASS: Database failure handled correctly"
        );

    } catch (error) {
        console.error("FAIL:", error.message);
        process.exitCode = 1;

    } finally {
        env.MASTER_DATABASE_URI = originalURI;
        await mongoose.disconnect();
    }
}

testConnectionFailure();