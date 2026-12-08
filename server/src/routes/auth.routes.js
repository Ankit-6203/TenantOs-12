const express = require("express");

const { tenantResolver } = require("../middleware/tenantResolver");
const { login } = require("../controllers/auth.controller");

const router = express.Router();

// Resolve tenant before authentication.
router.post("/login", tenantResolver, login);

module.exports = router;
