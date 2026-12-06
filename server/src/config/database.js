const mongoose = require("mongoose");
const env = require("./env");

const connectMasterDatabase = async () => {
    if (!env.MASTER_DATABASE_URI) {
        throw new Error(
            "MASTER_DATABASE_URI is not configured"
        );
    }

    try {
        await mongoose.connect(
            env.MASTER_DATABASE_URI,
            {
                dbName: "tenantos_master",
                authSource: "admin",
                serverSelectionTimeoutMS: 10000,
                connectTimeoutMS: 10000
            }
        );

        console.log(
            "Master MongoDB connected successfully"
        );

        console.log(
            "Database:", mongoose.connection.name
        );

        return mongoose.connection;

    } catch (error) {
        console.error(
            "Master MongoDB connection failed"
        );

        throw error;
    }
};

module.exports = connectMasterDatabase;