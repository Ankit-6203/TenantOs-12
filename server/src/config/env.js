const dotenv = require("dotenv");

dotenv.config();

const env = {
    PORT: Number(process.env.PORT) || 5000,

    NODE_ENV: process.env.NODE_ENV || "development",

    MASTER_DATABASE_URI:
        process.env.MASTER_DATABASE_URI || "",

    CLIENT_ORIGIN:
        process.env.CLIENT_ORIGIN || "http://localhost:5173",

    TENANT_BASE_DOMAIN:
        process.env.TENANT_BASE_DOMAIN || "tenantos.com"
};

if (
    !Number.isInteger(env.PORT) ||
    env.PORT < 1 ||
    env.PORT > 65535
) {
    throw new Error("Invalid PORT configuration");
}

module.exports = env;
