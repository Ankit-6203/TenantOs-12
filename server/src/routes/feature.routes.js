const express = require("express");

const { tenantResolver } = require("../middleware/tenantResolver");
const authMiddleware = require("../middleware/authMiddleware");
const { tenantDatabase } = require("../middleware/tenantDatabase");
const { requirePermission } = require("../middleware/requirePermission");

const {
    listFeatures,
    updateFeature
} = require("../controllers/feature.controller");

const router = express.Router();

router.use(tenantResolver, authMiddleware, tenantDatabase);

router.get(
    "/",
    requirePermission("features.view"),
    listFeatures
);

router.patch(
    "/:key",
    requirePermission("features.manage"),
    updateFeature
);

module.exports = router;
