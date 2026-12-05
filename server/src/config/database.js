const mongoose = require("mongoose");
const env = require("./env");

const connectMasterDatabase = async () => {
    if (!env.MASTER_DATABASE_URI) {
        throw new Error(
            "MASTER_DATABASE_URI is not configured"
        );
    }

    try {
        await mongoose.connect(env.MASTER_DATABASE_URI);

        console.log(
            "Master MongoDB connected successfully"
        );
    } catch (error) {
        console.error(
            "Master MongoDB connection failed:",
            error.message
        );

        throw error;
    }
};

module.exports = connectMasterDatabase;
