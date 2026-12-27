/**
 * Billing HTTP controllers.
 *
 * Enforces verified tenant context (`assertTenantDatabaseContext(req)`) and
 * returns consistent JSON envelopes (`{ success: true, data }`).
 */

const { assertTenantDatabaseContext } = require("../utils/tenantContext");
const billingUsageService = require("../services/billingUsage.service");
const billingService = require("../services/billing.service");
const {
    validateUsageQuery,
    validateUsageHistoryQuery,
    validateCheckoutSessionPayload,
    validatePortalSessionPayload
} = require("../validators/billing.validator");

const getUsage = async (req, res, next) => {
    try {
        const { tenant } = assertTenantDatabaseContext(req);
        validateUsageQuery(req.query);

        const data = await billingUsageService.getCurrentAndPreviousUsage(
            tenant.tenantId
        );

        return res.status(200).json({
            success: true,
            message: "Billing usage retrieved successfully",
            data
        });
    } catch (error) {
        return next(error);
    }
};

const getUsageHistory = async (req, res, next) => {
    try {
        const { tenant } = assertTenantDatabaseContext(req);
        const query = validateUsageHistoryQuery(req.query);

        const data = await billingUsageService.getUsageHistory(
            tenant.tenantId,
            query
        );

        return res.status(200).json({
            success: true,
            message: "Usage history retrieved successfully",
            data
        });
    } catch (error) {
        return next(error);
    }
};

const getSubscription = async (req, res, next) => {
    try {
        const { tenant } = assertTenantDatabaseContext(req);
        validateUsageQuery(req.query);

        const data = await billingService.getSubscriptionStatus({ tenant });

        return res.status(200).json({
            success: true,
            message: "Subscription details retrieved successfully",
            data
        });
    } catch (error) {
        return next(error);
    }
};

const createCheckoutSession = async (req, res, next) => {
    try {
        const { tenant, user } = assertTenantDatabaseContext(req);
        const { planKey } = validateCheckoutSessionPayload(req.body);

        const data = await billingService.createCheckoutSessionForTenant({
            tenant,
            user,
            planKey
        });

        return res.status(201).json({
            success: true,
            message: "Checkout session created successfully",
            data
        });
    } catch (error) {
        return next(error);
    }
};

const createPortalSession = async (req, res, next) => {
    try {
        const { tenant } = assertTenantDatabaseContext(req);
        validatePortalSessionPayload(req.body, req.query);

        const data = await billingService.createPortalSessionForTenant({
            tenant
        });

        return res.status(201).json({
            success: true,
            message: "Billing portal session created successfully",
            data
        });
    } catch (error) {
        return next(error);
    }
};

module.exports = {
    getUsage,
    getUsageHistory,
    getSubscription,
    createCheckoutSession,
    createPortalSession
};
