/**
 * Public Stripe Webhook Router (`POST /api/webhooks/stripe`).
 *
 * Captures the exact raw HTTP body via `express.raw({ type: "application/json" })`
 * and must be mounted before `express.json()` so cryptographic Stripe signature
 * verification operates on the untouched raw payload Buffer. Relies on Stripe
 * signature verification rather than tenant request headers or user auth.
 */

const express = require("express");
const { handleStripeWebhook } = require("../controllers/stripeWebhookController");

const router = express.Router();

router.post(
    "/",
    express.raw({ type: "application/json", limit: "1mb" }),
    handleStripeWebhook
);

module.exports = router;
