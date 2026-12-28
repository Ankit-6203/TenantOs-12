/**
 * Tenant-scoped Billing and Usage API routes (`/api/billing`).
 *
 * Middleware order is strictly:
 *   tenantResolver -> authMiddleware -> tenantDatabase -> requirePermission -> controller
 *
 * Billing endpoints remain intentionally excluded from `trackBillableUsage`.
 */

const express = require("express");
const { tenantResolver } = require("../middleware/tenantResolver");
const authMiddleware = require("../middleware/authMiddleware");
const { tenantDatabase } = require("../middleware/tenantDatabase");
const { requirePermission } = require("../middleware/requirePermission");
const billingController = require("../controllers/billingController");

const router = express.Router();

router.get(
    "/usage",
    tenantResolver,
    authMiddleware,
    tenantDatabase,
    requirePermission("billing.view"),
    billingController.getUsage
);

router.get(
    "/usage/history",
    tenantResolver,
    authMiddleware,
    tenantDatabase,
    requirePermission("billing.view"),
    billingController.getUsageHistory
);

router.get(
    "/subscription",
    tenantResolver,
    authMiddleware,
    tenantDatabase,
    requirePermission("billing.view"),
    billingController.getSubscription
);

router.post(
    "/checkout-session",
    tenantResolver,
    authMiddleware,
    tenantDatabase,
    requirePermission("billing.manage"),
    billingController.createCheckoutSession
);

router.post(
    "/portal-session",
    tenantResolver,
    authMiddleware,
    tenantDatabase,
    requirePermission("billing.manage"),
    billingController.createPortalSession
);

module.exports = router;
