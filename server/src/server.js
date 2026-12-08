
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");

const env = require("./config/env");
const connectMasterDatabase = require("./config/database");

// Register the Tenant model
require("./models/Tenant");

const apiRoutes = require("./routes");
const notFound = require("./middleware/notFound");
const errorHandler = require("./middleware/errorHandler");

const app = express();

app.use(helmet());

// Allow configured production origins and local tenant origins.
const allowedOrigins = env.CLIENT_ORIGIN
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

app.use(
    cors({
        origin: (origin, callback) => {
            const isConfiguredOrigin =
                !origin || allowedOrigins.includes(origin);

            const isLocalTenantOrigin =
                /^http:\/\/(acme|globex)\.localhost:5173$/.test(origin || "");

            if (isConfiguredOrigin || isLocalTenantOrigin) {
                return callback(null, true);
            }

            return callback(new Error("Origin not allowed by CORS"));
        },

        methods: [
            "GET",
            "POST",
            "PUT",
            "PATCH",
            "DELETE",
            "OPTIONS"
        ],

        allowedHeaders: [
            "Content-Type",
            "Authorization",
            "X-Tenant-Host"
        ],

        credentials: true
    })
);

app.use(express.json());

app.use("/api", apiRoutes);

app.use(notFound);

app.use(errorHandler);

const startServer = async () => {
    try {
        await connectMasterDatabase();

        const server = app.listen(env.PORT, () => {
            console.log("--------------------------------");
            console.log("TenantOS Backend Started");
            console.log("--------------------------------");
            console.log(`Environment: ${env.NODE_ENV}`);
            console.log(`Port: ${env.PORT}`);
            console.log(`Health: http://localhost:${env.PORT}/api/health`);
            console.log("--------------------------------");
        });

        return server;
    } catch (error) {
        console.error("TenantOS startup failed:", error.message);
        process.exit(1);
    }
};

if (require.main === module) {
    startServer();
}

module.exports = {
    app,
    startServer
};
