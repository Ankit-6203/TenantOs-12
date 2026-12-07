const express = require("express");

const {
    tenantResolver
} = require("../middleware/tenantResolver");

const router = express.Router();

// Resolve tenant using the supplied hostname.
router.get("/resolve", tenantResolver, (req, res) => {
    res.status(200).json({
        success: true,
        message: "Tenant resolved successfully",
        data: {
            tenantId: req.tenant.tenantId,
            companyName: req.tenant.companyName,
            subdomain: req.tenant.subdomain,
            status: req.tenant.status,
            branding: req.tenant.branding
        }
    });
});

module.exports = router;