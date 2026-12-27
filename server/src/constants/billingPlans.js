/**
 * Centralized server-controlled billing plans and Stripe test-mode price lookup.
 *
 * Clients may submit only a symbolic plan key (`starter`, `pro`, `enterprise`).
 * Stripe price IDs, plan display names, and billing mode flags always resolve
 * from server configuration so clients can never supply arbitrary price IDs.
 */

const env = require("../config/env");

const BILLING_PLAN_KEYS = Object.freeze({
    STARTER: "starter",
    PRO: "pro",
    ENTERPRISE: "enterprise"
});

const BILLING_PLAN_CATALOG = Object.freeze({
    [BILLING_PLAN_KEYS.STARTER]: Object.freeze({
        key: BILLING_PLAN_KEYS.STARTER,
        name: "Starter",
        metered: true,
        priceEnvKey: "STRIPE_PRICE_STARTER"
    }),
    [BILLING_PLAN_KEYS.PRO]: Object.freeze({
        key: BILLING_PLAN_KEYS.PRO,
        name: "Pro",
        metered: true,
        priceEnvKey: "STRIPE_PRICE_PRO"
    }),
    [BILLING_PLAN_KEYS.ENTERPRISE]: Object.freeze({
        key: BILLING_PLAN_KEYS.ENTERPRISE,
        name: "Enterprise",
        metered: true,
        priceEnvKey: "STRIPE_PRICE_ENTERPRISE"
    })
});

const VALID_PLAN_KEYS = Object.freeze(Object.keys(BILLING_PLAN_CATALOG));

/**
 * Resolves a validated plan key into its server-side plan descriptor and
 * configured Stripe price ID.
 *
 * @param {string} planKey - Normalized symbolic plan key.
 * @param {object} [envSource=env] - Environment source override for tests.
 * @returns {{ key: string, name: string, metered: boolean, priceEnvKey: string, priceId: string } | null}
 */
function resolveBillingPlan(planKey, envSource = env) {
    if (typeof planKey !== "string") {
        return null;
    }

    const normalized = planKey.trim().toLowerCase();
    const plan = BILLING_PLAN_CATALOG[normalized];
    if (!plan) {
        return null;
    }

    const rawPriceId = envSource && typeof envSource[plan.priceEnvKey] === "string"
        ? envSource[plan.priceEnvKey].trim()
        : "";

    return {
        key: plan.key,
        name: plan.name,
        metered: plan.metered,
        priceEnvKey: plan.priceEnvKey,
        priceId: rawPriceId
    };
}

/**
 * Looks up a symbolic plan descriptor from a Stripe price ID stored on a
 * billing record.
 *
 * @param {string} priceId - Stripe price identifier.
 * @param {object} [envSource=env] - Environment source override for tests.
 * @returns {{ key: string, name: string, metered: boolean } | null}
 */
function findPlanByPriceId(priceId, envSource = env) {
    if (typeof priceId !== "string" || !priceId.trim()) {
        return null;
    }

    const target = priceId.trim();
    for (const key of VALID_PLAN_KEYS) {
        const plan = resolveBillingPlan(key, envSource);
        if (plan && plan.priceId && plan.priceId === target) {
            return {
                key: plan.key,
                name: plan.name,
                metered: plan.metered
            };
        }
    }

    return null;
}

module.exports = {
    BILLING_PLAN_KEYS,
    BILLING_PLAN_CATALOG,
    VALID_PLAN_KEYS,
    resolveBillingPlan,
    findPlanByPriceId
};
