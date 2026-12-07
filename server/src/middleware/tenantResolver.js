
const env = require("../config/env");

const {
    findTenantBySubdomain
} = require("../services/tenant.service");

// Create a consistent error for the central error handler.
const createHttpError = (statusCode, code, message) => {
    const error = new Error(message);
    error.statusCode = statusCode;
    error.code = code;

    return error;
};

// Read hostname from the configured source.
const getRequestHostname = (req) => {
    const source = env.TENANT_HOST_SOURCE;

    if (source === "header") {
        return req.get("X-Tenant-Host");
    }

    if (source === "request") {
        return req.hostname;
    }

    throw createHttpError(
        500,
        "INVALID_HOST_SOURCE",
        "Tenant hostname source is incorrectly configured"
    );
};

// Validate hostname and extract its tenant subdomain.
const extractTenantSubdomain = (rawHostname) => {
    if (
        typeof rawHostname !== "string" ||
        !rawHostname.trim()
    ) {
        throw createHttpError(
            400,
            "INVALID_HOSTNAME",
            "Tenant hostname is required"
        );
    }

    const hostname = rawHostname
        .trim()
        .toLowerCase()
        .replace(/\.$/, "");

    const baseDomain = env.TENANT_BASE_DOMAIN
        .trim()
        .toLowerCase()
        .replace(/\.$/, "");

    if (
        !baseDomain ||
        hostname.includes("://") ||
        /[\/\\?#@:,\s]/.test(hostname)
    ) {
        throw createHttpError(
            400,
            "INVALID_HOSTNAME",
            "Invalid hostname format"
        );
    }

    // Root domain does not identify a tenant.
    if (hostname === baseDomain) {
        throw createHttpError(
            400,
            "NO_TENANT_SUBDOMAIN",
            "No tenant subdomain was provided"
        );
    }

    const domainSuffix = `.${baseDomain}`;

    // Ensure the hostname belongs to TenantOS.
    if (!hostname.endsWith(domainSuffix)) {
        throw createHttpError(
            400,
            "INVALID_HOSTNAME",
            "Hostname does not belong to the configured tenant domain"
        );
    }

    const subdomain = hostname.slice(
        0,
        -domainSuffix.length
    );

    // Support exactly one tenant subdomain.
    if (
        subdomain.includes(".") ||
        !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(subdomain) ||
        subdomain.length > 63
    ) {
        throw createHttpError(
            400,
            "INVALID_HOSTNAME",
            "Invalid tenant subdomain"
        );
    }

    return subdomain;
};

// Main Express tenant resolution middleware.
const tenantResolver = async (req, res, next) => {
    try {
        // 1. Get incoming hostname.
        const rawHostname = getRequestHostname(req);

        // 2. Validate and extract subdomain.
        const subdomain =
            extractTenantSubdomain(rawHostname);

        // 3. Search master database.
        const tenant =
            await findTenantBySubdomain(subdomain);

        // 4. Check whether tenant exists.
        if (!tenant) {
            throw createHttpError(
                404,
                "TENANT_NOT_FOUND",
                "Tenant not found"
            );
        }

        // 5. Check tenant status.
        if (tenant.status !== "active") {
            throw createHttpError(
                403,
                "TENANT_INACTIVE",
                "Access unavailable for this tenant"
            );
        }

        // 6. Attach tenant to request.
        req.tenant = tenant;

        console.log(
            `Tenant resolved successfully: ${tenant.subdomain}`
        );

        // 7. Continue to the next middleware/controller.
        next();

    } catch (error) {
        next(error);
    }
};

module.exports = {
    tenantResolver,
    extractTenantSubdomain
};
