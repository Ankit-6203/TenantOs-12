
const express = require("express");

const tenantRoutes = require("./tenant.routes");

const router = express.Router();

// Public health check - no tenant resolution required.
router.get("/health", (req, res) => {
    res.status(200).json({
        success: true,
        message: "TenantOS backend is running"
    });
});

// Tenant-specific routes.
router.use("/tenant", tenantRoutes);

module.exports = router;
