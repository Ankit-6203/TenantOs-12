const express = require("express");

const tenantRoutes = require("./tenant.routes");
const authRoutes = require("./auth.routes");

const router = express.Router();

// Public health check.
router.get("/health", (req, res) => {
    res.status(200).json({
        success: true,
        message: "TenantOS backend is running"
    });
});

// Tenant routes.
router.use("/tenant", tenantRoutes);

// Authentication routes.
router.use("/auth", authRoutes);

module.exports = router;