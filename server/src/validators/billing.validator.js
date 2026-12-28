/**
 * Input validators for billing endpoints.
 *
 * Rejects forbidden client-override fields (such as `tenantId`, `databaseName`,
 * `priceId`, `customerId`, `subscriptionId`, or redirect URLs) and enforces
 * strict scalar date and plan validation.
 */

const { VALID_PLAN_KEYS } = require("../constants/billingPlans");
const { parseUtcDateString } = require("../services/billingUsage.service");

const FORBIDDEN_BILLING_FIELDS = new Set([
    "tenantId",
    "databaseName",
    "priceId",
    "stripePriceId",
    "customerId",
    "stripeCustomerId",
    "subscriptionId",
    "stripeSubscriptionId",
    "successUrl",
    "cancelUrl",
    "returnUrl",
    "mode"
]);

const createBillingValidationError = (statusCode, code, message) => {
    const error = new Error(message);
    error.statusCode = statusCode;
    error.code = code;
    return error;
};

const ensurePlainObject = (value, message = "Request payload must be a JSON object") => {
    if (value === undefined) {
        return {};
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw createBillingValidationError(400, "BILLING_VALIDATION_ERROR", message);
    }
    return value;
};

const assertNoForbiddenFields = (source, locationName) => {
    if (!source || typeof source !== "object") {
        return;
    }

    for (const key of Object.keys(source)) {
        if (FORBIDDEN_BILLING_FIELDS.has(key)) {
            throw createBillingValidationError(
                400,
                "BILLING_VALIDATION_ERROR",
                `Forbidden field '${key}' in ${locationName}`
            );
        }
    }
};

const validateUsageQuery = (query = {}) => {
    const safeQuery = ensurePlainObject(query, "Invalid billing query parameters");
    assertNoForbiddenFields(safeQuery, "query");

    const keys = Object.keys(safeQuery);
    if (keys.length > 0) {
        throw createBillingValidationError(
            400,
            "BILLING_VALIDATION_ERROR",
            `Unsupported query parameter '${keys[0]}'`
        );
    }

    return {};
};

const validateUsageHistoryQuery = (query = {}) => {
    const safeQuery = ensurePlainObject(query, "Invalid usage history query");
    assertNoForbiddenFields(safeQuery, "query");

    const allowedKeys = new Set(["from", "to", "includeZeroDays"]);
    for (const key of Object.keys(safeQuery)) {
        if (!allowedKeys.has(key)) {
            throw createBillingValidationError(
                400,
                "BILLING_VALIDATION_ERROR",
                `Unsupported query parameter '${key}'`
            );
        }
    }

    let from;
    let to;
    if (safeQuery.from !== undefined) {
        if (Array.isArray(safeQuery.from) || typeof safeQuery.from !== "string") {
            throw createBillingValidationError(
                400,
                "BILLING_INVALID_DATE_RANGE",
                "Invalid `from` date parameter; expected YYYY-MM-DD"
            );
        }
        parseUtcDateString(safeQuery.from, "from");
        from = safeQuery.from.trim();
    }

    if (safeQuery.to !== undefined) {
        if (Array.isArray(safeQuery.to) || typeof safeQuery.to !== "string") {
            throw createBillingValidationError(
                400,
                "BILLING_INVALID_DATE_RANGE",
                "Invalid `to` date parameter; expected YYYY-MM-DD"
            );
        }
        parseUtcDateString(safeQuery.to, "to");
        to = safeQuery.to.trim();
    }

    let includeZeroDays = true;
    if (safeQuery.includeZeroDays !== undefined) {
        if (safeQuery.includeZeroDays === "false" || safeQuery.includeZeroDays === false) {
            includeZeroDays = false;
        } else if (safeQuery.includeZeroDays === "true" || safeQuery.includeZeroDays === true) {
            includeZeroDays = true;
        } else {
            throw createBillingValidationError(
                400,
                "BILLING_VALIDATION_ERROR",
                "Invalid `includeZeroDays` parameter; expected boolean"
            );
        }
    }

    return {
        from,
        to,
        includeZeroDays
    };
};

const validateCheckoutSessionPayload = (body = {}) => {
    const safeBody = ensurePlainObject(body);
    assertNoForbiddenFields(safeBody, "body");

    const allowedKeys = new Set(["plan", "planKey"]);
    for (const key of Object.keys(safeBody)) {
        if (!allowedKeys.has(key)) {
            throw createBillingValidationError(
                400,
                "BILLING_VALIDATION_ERROR",
                `Unsupported field '${key}' in request body`
            );
        }
    }

    const rawPlan = safeBody.planKey !== undefined ? safeBody.planKey : safeBody.plan;
    if (typeof rawPlan !== "string" || !rawPlan.trim()) {
        throw createBillingValidationError(
            400,
            "BILLING_INVALID_PLAN",
            `Plan key is required; expected one of: ${VALID_PLAN_KEYS.join(", ")}`
        );
    }

    const normalizedPlan = rawPlan.trim().toLowerCase();
    if (!VALID_PLAN_KEYS.includes(normalizedPlan)) {
        throw createBillingValidationError(
            400,
            "BILLING_INVALID_PLAN",
            `Invalid billing plan; expected one of: ${VALID_PLAN_KEYS.join(", ")}`
        );
    }

    return {
        planKey: normalizedPlan
    };
};

const validatePortalSessionPayload = (body = {}, query = {}) => {
    const safeBody = ensurePlainObject(body);
    assertNoForbiddenFields(safeBody, "body");
    assertNoForbiddenFields(query, "query");

    if (Object.keys(safeBody).length > 0) {
        throw createBillingValidationError(
            400,
            "BILLING_VALIDATION_ERROR",
            "Portal session request body does not accept custom parameters"
        );
    }

    return {};
};

module.exports = {
    validateUsageQuery,
    validateUsageHistoryQuery,
    validateCheckoutSessionPayload,
    validatePortalSessionPayload
};
