const mongoose = require("mongoose");

const {
    closeAllTenantConnections
} = require("../config/tenantConnectionManager");

const {
    drainPendingUsageWrites
} = require("../middleware/trackBillableUsage");

const installGracefulShutdown = (
    server,
    { usageSyncWorker = null } = {}
) => {
    let shuttingDown = false;

    const shutdown = async (signal) => {
        if (shuttingDown) return;

        shuttingDown = true;

        console.log(`Received ${signal}. Starting graceful shutdown...`);

        let hasErrors = false;

        const timeout = setTimeout(() => {
            console.error("Graceful shutdown timed out");
            process.exit(1);
        }, 30000);

        const runStep = async (name, operation) => {
            try {
                await operation();
                console.log(`${name} completed`);
            } catch (error) {
                hasErrors = true;

                console.error(
                    `${name} failed:`,
                    error.code || error.name || "UNKNOWN_ERROR"
                );
            }
        };

        try {
            // 1. Stop accepting requests and drain HTTP connections.
            await runStep("HTTP server drain", () => (
                new Promise((resolve, reject) => {
                    server.close((error) => {
                        if (error) {
                            reject(error);
                            return;
                        }

                        resolve();
                    });
                })
            ));

            // 2. Stop worker and wait for its active cycle.
            if (usageSyncWorker) {
                await runStep("Usage sync worker stop", () => (
                    usageSyncWorker.stop()
                ));
            }

            // 3. Drain pending usage writes.
            await runStep("Pending usage writes drain", async () => {
                const result = await drainPendingUsageWrites();

                if (result?.timedOut) {
                    hasErrors = true;
                    console.warn("Pending usage writes drain timed out");
                }
            });

            // 4. Close tenant connections.
            await runStep("Tenant connections close", () => (
                closeAllTenantConnections()
            ));

            // 5. Always attempt master MongoDB disconnect.
            await runStep("Master MongoDB disconnect", () => (
                mongoose.disconnect()
            ));
        } finally {
            clearTimeout(timeout);
        }

        if (hasErrors) {
            console.error(
                "Graceful shutdown completed with errors"
            );
            process.exit(1);
            return;
        }

        console.log("Graceful shutdown completed");
        process.exit(0);
    };

    process.on("SIGINT", () => shutdown("SIGINT"));
    process.on("SIGTERM", () => shutdown("SIGTERM"));
};

module.exports = {
    installGracefulShutdown
};
