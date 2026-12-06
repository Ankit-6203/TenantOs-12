
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");

const env = require("./config/env");
const connectMasterDatabase = require("./config/database");

// Register the Tenant model on the default Mongoose connection
require("./models/Tenant");

const apiRoutes = require("./routes");

const notFound = require("./middleware/notFound");
const errorHandler = require("./middleware/errorHandler");

const app = express();

// Security headers
app.use(helmet());

// CORS configuration
app.use(
    cors({
        origin: env.CLIENT_ORIGIN,
        credentials: true
    })
);

// JSON parsing
app.use(express.json());

// API routes
app.use("/api", apiRoutes);

// 404 handling
app.use(notFound);

// Centralized error handling
app.use(errorHandler);

// Start application only after DB connection
const startServer = async () => {
    try {
        await connectMasterDatabase();

        const server = app.listen(env.PORT, () => {
            console.log("--------------------------------");
            console.log("TenantOS Backend Started");
            console.log("--------------------------------");
            console.log(`Environment: ${env.NODE_ENV}`);
            console.log(`Port: ${env.PORT}`);
            console.log(
                `Health: http://localhost:${env.PORT}/api/health`
            );
            console.log("--------------------------------");
        });

        return server;

    } catch (error) {
        console.error(
            "TenantOS startup failed:",
            error.message
        );

        process.exit(1);
    }
};

// Allow importing app without automatically starting server
if (require.main === module) {
    startServer();
}

module.exports = {
    app,
    startServer
};
