const express = require("express");
const cors = require("cors");
const helmet = require("helmet");

const env = require("./config/env");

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

// Parse JSON request bodies
app.use(express.json());

// API routes
app.use("/api", apiRoutes);

// Handle unknown routes
app.use(notFound);

// Centralized error handler
app.use(errorHandler);

// Start server
const startServer = () => {
    app.listen(env.PORT, () => {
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
};

startServer();
