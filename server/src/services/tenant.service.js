
const Tenant = require("../models/Tenant");

/**
 * Find a tenant using its subdomain.
 *
 * @param {string} subdomain
 * @returns {Promise<Object|null>}
 */
const findTenantBySubdomain = async (subdomain) => {
    if (
        typeof subdomain !== "string" ||
        !subdomain.trim()
    ) {
        throw new Error("Valid subdomain is required");
    }

    const normalizedSubdomain = subdomain
        .trim()
        .toLowerCase();

    const tenant = await Tenant.findOne({
        subdomain: normalizedSubdomain
    })
        .select(
            "_id tenantId companyName subdomain databaseName status branding createdAt updatedAt"
        )
        .lean();

    return tenant;
};

module.exports = {
    findTenantBySubdomain
};
