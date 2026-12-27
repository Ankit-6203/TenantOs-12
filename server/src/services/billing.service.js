/**
 * Tenant billing service for subscription status, Stripe Checkout sessions,
 * and Stripe Billing Portal sessions.
 */

const crypto = require("crypto");
const mongoose = require("mongoose");
const env = require("../config/env");
const { resolveBillingPlan, findPlanByPriceId } = require("../constants/billingPlans");
const {
    assertValidTenantId,
    findTenantBillingByTenantId,
    ensureTenantStripeCustomer
} = require("./tenantBillingStore.service");
const {
    createStripeClient,
    resolveCheckoutUrls,
    resolvePortalReturnUrl
} = require("./stripe.service");

const activeCustomerProvisionLocks = new Map();

// Subscription states considered live/managed: block duplicate Checkout and direct to Portal.
const LIVE_SUBSCRIPTION_STATUSES = new Set(["active", "trialing"]);

// Subscription states representing an existing recoverable/paused subscription: block duplicate Checkout and direct to Portal.
const RECOVERABLE_SUBSCRIPTION_STATUSES = new Set([
    "past_due",
    "unpaid",
    "incomplete",
    "paused"
]);

// Terminated subscription states eligible to start a fresh Checkout subscription.
const TERMINATED_SUBSCRIPTION_STATUSES = new Set([
    "none",
    "canceled",
    "incomplete_expired"
]);

const createBillingServiceError = (statusCode, code, message) => {
    const error = new Error(message);
    error.statusCode = statusCode;
    error.code = code;
    return error;
};

/**
 * In-process optimization serializing Stripe customer resolution per tenant.
 * Cross-instance safety relies on deterministic tenant-level Stripe idempotency
 * keys plus the unique `tenantId` index enforced in `tenant_billing`.
 */
const withTenantCustomerLock = async (tenantId, task) => {
    const previous = activeCustomerProvisionLocks.get(tenantId) || Promise.resolve();
    let release;
    const current = new Promise((resolve) => {
        release = resolve;
    });

    activeCustomerProvisionLocks.set(tenantId, current);

    try {
        await previous;
        return await task();
    } finally {
        release();
        if (activeCustomerProvisionLocks.get(tenantId) === current) {
            activeCustomerProvisionLocks.delete(tenantId);
        }
    }
};

const toIsoOrNull = (value) => {
    if (!value) {
        return null;
    }
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
};

const assertCheckoutAllowedForSubscriptionState = (billingRecord) => {
    if (!billingRecord) {
        return;
    }

    const rawStatus =
        typeof billingRecord.subscriptionStatus === "string"
            ? billingRecord.subscriptionStatus.trim().toLowerCase()
            : "none";
    const status = rawStatus || "none";
    const hasSubscriptionId =
        typeof billingRecord.stripeSubscriptionId === "string" &&
        billingRecord.stripeSubscriptionId.trim().length > 0;

    if (LIVE_SUBSCRIPTION_STATUSES.has(status)) {
        throw createBillingServiceError(
            409,
            "BILLING_SUBSCRIPTION_ALREADY_ACTIVE",
            "Tenant already has an active subscription; use the billing portal to manage it"
        );
    }

    if (RECOVERABLE_SUBSCRIPTION_STATUSES.has(status)) {
        throw createBillingServiceError(
            409,
            "BILLING_SUBSCRIPTION_REQUIRES_PORTAL",
            "Existing tenant subscription must be resolved through the billing portal"
        );
    }

    if (!TERMINATED_SUBSCRIPTION_STATUSES.has(status) && hasSubscriptionId) {
        throw createBillingServiceError(
            409,
            "BILLING_SUBSCRIPTION_REQUIRES_PORTAL",
            "Existing tenant subscription must be managed through the billing portal"
        );
    }
};

/**
 * Retrieves current subscription metadata for the verified tenant from
 * `tenantos_master.tenant_billing`. Never exposes internal Stripe secrets.
 */
async function getSubscriptionStatus({ tenant }, options = {}) {
    const safeTenantId = assertValidTenantId(tenant?.tenantId);
    const masterConnection = options.masterConnection || mongoose.connection;
    const envSource = options.env || env;

    const record = await findTenantBillingByTenantId(safeTenantId, {
        masterConnection
    });

    if (!record) {
        return {
            tenantId: safeTenantId,
            hasCustomer: false,
            hasSubscription: false,
            subscriptionStatus: "none",
            planKey: null,
            planName: null,
            billingPeriodStart: null,
            billingPeriodEnd: null,
            updatedAt: null
        };
    }

    const matchedPlan = findPlanByPriceId(record.stripePriceId, envSource);

    return {
        tenantId: safeTenantId,
        hasCustomer: Boolean(record.stripeCustomerId),
        hasSubscription: Boolean(record.stripeSubscriptionId),
        subscriptionStatus: record.subscriptionStatus || "none",
        planKey: matchedPlan ? matchedPlan.key : null,
        planName: record.planName || (matchedPlan ? matchedPlan.name : null),
        billingPeriodStart: toIsoOrNull(record.billingPeriodStart),
        billingPeriodEnd: toIsoOrNull(record.billingPeriodEnd),
        updatedAt: toIsoOrNull(record.updatedAt)
    };
}

/**
 * Creates a Stripe Checkout subscription session using a server-resolved
 * plan configuration and verified tenant identity.
 */
async function createCheckoutSessionForTenant(
    { tenant, planKey },
    options = {}
) {
    const safeTenantId = assertValidTenantId(tenant?.tenantId);
    const envSource = options.env || env;
    const masterConnection = options.masterConnection || mongoose.connection;
    const stripeClient = options.stripeClient || createStripeClient({ env: envSource });

    const plan = resolveBillingPlan(planKey, envSource);
    if (!plan) {
        throw createBillingServiceError(
            400,
            "BILLING_INVALID_PLAN",
            "Invalid billing plan; expected starter, pro, or enterprise"
        );
    }

    if (!plan.priceId) {
        throw createBillingServiceError(
            503,
            "BILLING_PLAN_NOT_CONFIGURED",
            `Selected plan '${plan.key}' is not configured on the server`
        );
    }

    const { successUrl, cancelUrl } = resolveCheckoutUrls(tenant, envSource);

    const billingRecord = await withTenantCustomerLock(safeTenantId, async () => {
        const existing = await findTenantBillingByTenantId(safeTenantId, {
            masterConnection
        });

        assertCheckoutAllowedForSubscriptionState(existing);

        if (existing && existing.stripeCustomerId) {
            return existing;
        }

        // Canonical tenant-level billing email only (never initiating admin's personal email),
        // keeping Stripe idempotency payloads identical across instances and admins.
        const canonicalBillingEmail =
            typeof tenant?.billingEmail === "string" && tenant.billingEmail.trim()
                ? tenant.billingEmail.trim()
                : undefined;

        const customer = await stripeClient.createCustomer({
            tenantId: safeTenantId,
            subdomain: tenant.subdomain || "",
            billingEmail: canonicalBillingEmail,
            idempotencyKey: `tenantos_customer_${safeTenantId}`
        });

        return ensureTenantStripeCustomer(
            {
                tenantId: safeTenantId,
                stripeCustomerId: customer.id
            },
            {
                masterConnection,
                requireIndexCapability: options.requireIndexCapability
            }
        );
    });

    const session = await stripeClient.createCheckoutSession({
        customerId: billingRecord.stripeCustomerId,
        priceId: plan.priceId,
        metered: plan.metered,
        tenantId: safeTenantId,
        subdomain: tenant.subdomain || "",
        successUrl,
        cancelUrl,
        idempotencyKey: options.idempotencyKey || crypto.randomUUID()
    });

    return {
        tenantId: safeTenantId,
        sessionId: session.id,
        url: session.url,
        mode: "subscription",
        plan: {
            key: plan.key,
            name: plan.name,
            metered: plan.metered
        }
    };
}

/**
 * Creates a Stripe Billing Portal session for an existing tenant customer.
 */
async function createPortalSessionForTenant({ tenant }, options = {}) {
    const safeTenantId = assertValidTenantId(tenant?.tenantId);
    const envSource = options.env || env;
    const masterConnection = options.masterConnection || mongoose.connection;
    const stripeClient = options.stripeClient || createStripeClient({ env: envSource });

    const billingRecord = await findTenantBillingByTenantId(safeTenantId, {
        masterConnection
    });

    if (!billingRecord || !billingRecord.stripeCustomerId) {
        throw createBillingServiceError(
            404,
            "BILLING_CUSTOMER_NOT_FOUND",
            "No billing customer exists for this tenant"
        );
    }

    const returnUrl = resolvePortalReturnUrl(tenant, envSource);
    const session = await stripeClient.createBillingPortalSession({
        customerId: billingRecord.stripeCustomerId,
        returnUrl,
        idempotencyKey: options.idempotencyKey || crypto.randomUUID()
    });

    return {
        tenantId: safeTenantId,
        sessionId: session.id,
        url: session.url
    };
}

module.exports = {
    LIVE_SUBSCRIPTION_STATUSES,
    RECOVERABLE_SUBSCRIPTION_STATUSES,
    TERMINATED_SUBSCRIPTION_STATUSES,
    getSubscriptionStatus,
    createCheckoutSessionForTenant,
    createPortalSessionForTenant
};
