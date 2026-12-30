const dotenv = require("dotenv");

dotenv.config();

const NODE_ENV = process.env.NODE_ENV || "development";
const isProduction = NODE_ENV === "production";

const configuredDomains = (
    process.env.TENANT_BASE_DOMAINS ||
    process.env.TENANT_BASE_DOMAIN ||
    "tenantos.com"
)
    .split(",")
    .map((domain) => domain.trim().toLowerCase().replace(/\.$/, ""))
    .filter((domain) => domain && (!isProduction || (domain !== "localhost" && !domain.endsWith(".localhost"))));

const TENANT_BASE_DOMAINS = [
    ...new Set([
        ...configuredDomains,
        "tenantos.com",
        ...(isProduction ? [] : ["localhost"])
    ])
];

const defaultHostSource = isProduction ? "request" : "header";
const TENANT_HOST_SOURCE = (
    process.env.TENANT_HOST_SOURCE || defaultHostSource
)
    .trim()
    .toLowerCase();


const readInteger = (name, defaultValue, min, max) => {
    const rawValue = process.env[name];

    if (rawValue === undefined) {
        return defaultValue;
    }

    const value = Number(rawValue);

    if (
        !/^\d+$/.test(rawValue.trim()) ||
        !Number.isSafeInteger(value) ||
        value < min ||
        value > max
    ) {
        throw new Error(
            `Invalid ${name}: expected integer between ${min} and ${max}`
        );
    }

    return value;
};


const readBoolean = (name, defaultValue = false) => {
    const rawValue = process.env[name];

    if (rawValue === undefined || rawValue.trim() === "") {
        return defaultValue;
    }

    const normalized = rawValue.trim().toLowerCase();
    if (normalized === "true") {
        return true;
    }
    if (normalized === "false") {
        return false;
    }

    throw new Error(
        `Invalid ${name}: expected 'true' or 'false'`
    );
};


const env = {
    PORT: Number(process.env.PORT) || 5000,
    NODE_ENV,
    MASTER_DATABASE_URI: process.env.MASTER_DATABASE_URI || "",
    CLIENT_ORIGIN: process.env.CLIENT_ORIGIN || "http://localhost:5173",
    TENANT_BASE_DOMAIN: process.env.TENANT_BASE_DOMAIN || "tenantos.com",
    TENANT_BASE_DOMAINS,
    TENANT_HOST_SOURCE,
    JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET || "",
    JWT_ACCESS_EXPIRES_IN: process.env.JWT_ACCESS_EXPIRES_IN || "15m",

    STRIPE_SECRET_KEY: (process.env.STRIPE_SECRET_KEY || "").trim(),
    STRIPE_WEBHOOK_SECRET: (process.env.STRIPE_WEBHOOK_SECRET || "").trim(),
    STRIPE_SUCCESS_URL: (process.env.STRIPE_SUCCESS_URL || "").trim(),
    STRIPE_CANCEL_URL: (process.env.STRIPE_CANCEL_URL || "").trim(),
    STRIPE_PORTAL_RETURN_URL: (process.env.STRIPE_PORTAL_RETURN_URL || "").trim(),
    STRIPE_PRICE_STARTER: (process.env.STRIPE_PRICE_STARTER || "").trim(),
    STRIPE_PRICE_PRO: (process.env.STRIPE_PRICE_PRO || "").trim(),
    STRIPE_PRICE_ENTERPRISE: (process.env.STRIPE_PRICE_ENTERPRISE || "").trim(),
    STRIPE_API_BASE_URL: (process.env.STRIPE_API_BASE_URL || "https://api.stripe.com").trim(),
    STRIPE_API_VERSION: (process.env.STRIPE_API_VERSION || "").trim(),
    STRIPE_METER_EVENT_NAME: (process.env.STRIPE_METER_EVENT_NAME || "").trim(),
    STRIPE_TIMEOUT_MS: readInteger(
        "STRIPE_TIMEOUT_MS", 10000, 1000, 60000
    ),
    STRIPE_MAX_NETWORK_RETRIES: readInteger(
        "STRIPE_MAX_NETWORK_RETRIES", 2, 0, 5
    ),

    BILLING_USAGE_SYNC_ENABLED: readBoolean(
        "BILLING_USAGE_SYNC_ENABLED", false
    ),

    BILLING_USAGE_SYNC_INTERVAL_MS: readInteger(
        "BILLING_USAGE_SYNC_INTERVAL_MS", 60000, 5000, 3600000
    ),

    BILLING_USAGE_SYNC_BATCH_SIZE: readInteger(
        "BILLING_USAGE_SYNC_BATCH_SIZE", 50, 1, 500
    ),

    TENANT_MAX_CONNECTIONS: readInteger(
        "TENANT_MAX_CONNECTIONS", 20, 1, 100
    ),

    TENANT_MAX_POOL_SIZE: readInteger(
        "TENANT_MAX_POOL_SIZE", 10, 1, 100
    ),

    TENANT_MIN_POOL_SIZE: readInteger(
        "TENANT_MIN_POOL_SIZE", 0, 0, 100
    ),

    TENANT_CONNECT_TIMEOUT_MS: readInteger(
        "TENANT_CONNECT_TIMEOUT_MS", 10000, 100, 120000
    ),

    TENANT_SERVER_SELECTION_TIMEOUT_MS: readInteger(
        "TENANT_SERVER_SELECTION_TIMEOUT_MS", 10000, 100, 120000
    ),

    TENANT_WAIT_QUEUE_TIMEOUT_MS: readInteger(
        "TENANT_WAIT_QUEUE_TIMEOUT_MS", 10000, 100, 120000
    ),

    TENANT_MAX_IDLE_TIME_MS: readInteger(
        "TENANT_MAX_IDLE_TIME_MS", 60000, 0, 3600000
    )

};

if (!Number.isInteger(env.PORT) || env.PORT < 1 || env.PORT > 65535) {
    throw new Error("Invalid PORT configuration");
}

if (!["header", "request"].includes(env.TENANT_HOST_SOURCE)) {
    throw new Error("Invalid TENANT_HOST_SOURCE configuration");
}

if (isProduction && env.TENANT_HOST_SOURCE === "header") {
    throw new Error("TENANT_HOST_SOURCE=header is not allowed in production");
}

if (isProduction && !env.JWT_ACCESS_SECRET) {
    throw new Error("JWT_ACCESS_SECRET is required in production");
}


if (env.TENANT_MIN_POOL_SIZE > env.TENANT_MAX_POOL_SIZE) {
    throw new Error(
        "TENANT_MIN_POOL_SIZE cannot exceed TENANT_MAX_POOL_SIZE"
    );
}


module.exports = env;
