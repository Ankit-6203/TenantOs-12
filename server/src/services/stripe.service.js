/**
 * Centralized server-side Stripe Billing REST client (test-mode enforced in
 * non-production environments).
 *
 * Uses Node's built-in `fetch` with a pinned Stripe API version header, explicit
 * timeouts, and idempotency keys so no secret keys, raw Stripe payloads, or
 * internal client details ever escape to API callers.
 */

const crypto = require("crypto");
const env = require("../config/env");

const DEFAULT_STRIPE_API_BASE_URL = "https://api.stripe.com";
const DEFAULT_STRIPE_API_VERSION = "2024-12-18.acacia";

const createStripeIntegrationError = (statusCode, code, message) => {
    const error = new Error(message);
    error.statusCode = statusCode;
    error.code = code;
    return error;
};

const getEnvValue = (envSource, key, fallback = "") => {
    const source = envSource || env;
    const raw = source && typeof source[key] === "string" ? source[key].trim() : "";
    return raw || fallback;
};

const getStripeSecretKey = (envSource = env) => {
    const secretKey = getEnvValue(envSource, "STRIPE_SECRET_KEY");
    if (!secretKey) {
        throw createStripeIntegrationError(
            503,
            "BILLING_STRIPE_NOT_CONFIGURED",
            "Stripe billing secret key is not configured"
        );
    }

    const nodeEnv = getEnvValue(envSource, "NODE_ENV", "development").toLowerCase();
    if (
        nodeEnv !== "production" &&
        !secretKey.startsWith("sk_test_") &&
        !secretKey.startsWith("rk_test_")
    ) {
        throw createStripeIntegrationError(
            503,
            "BILLING_STRIPE_TEST_MODE_REQUIRED",
            "Stripe test-mode API key is required outside production"
        );
    }

    return secretKey;
};

const parseTrustedOrigins = (envSource = env) => {
    const rawOrigins = getEnvValue(envSource, "CLIENT_ORIGIN", "http://localhost:5173");
    const parsed = [];

    for (const entry of rawOrigins.split(",")) {
        const trimmed = entry.trim();
        if (!trimmed || trimmed === "*") {
            continue;
        }
        try {
            const url = new URL(trimmed);
            if (url.protocol === "http:" || url.protocol === "https:") {
                parsed.push(url);
            }
        } catch {
            // Ignore malformed static origin entries
        }
    }

    return parsed;
};

const isTrustedFrontendUrl = (candidateUrl, envSource = env, options = {}) => {
    let parsed;
    try {
        parsed = new URL(candidateUrl);
    } catch {
        return false;
    }

    if (parsed.username || parsed.password) {
        return false;
    }

    const nodeEnv = getEnvValue(envSource, "NODE_ENV", "development").toLowerCase();
    const isProduction = nodeEnv === "production";

    if (isProduction && parsed.protocol !== "https:") {
        return false;
    }

    if (!isProduction && parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        return false;
    }

    const hostname = parsed.hostname.toLowerCase();
    const trustedOrigins = parseTrustedOrigins(envSource);
    const tenantSubdomain =
        typeof options.tenant?.subdomain === "string" && options.tenant.subdomain.trim()
            ? options.tenant.subdomain.trim().toLowerCase()
            : null;

    for (const originUrl of trustedOrigins) {
        if (originUrl.origin.toLowerCase() === parsed.origin.toLowerCase()) {
            return true;
        }
    }

    const baseDomains = Array.isArray(envSource?.TENANT_BASE_DOMAINS)
        ? envSource.TENANT_BASE_DOMAINS
        : ["tenantos.com", ...(isProduction ? [] : ["localhost"])];

    for (const baseDomain of baseDomains) {
        const normalizedBase = String(baseDomain || "").trim().toLowerCase();
        if (!normalizedBase) {
            continue;
        }

        if (!isProduction && (normalizedBase === "localhost" || hostname.endsWith(".localhost"))) {
            const isLocalSubdomain =
                hostname === "localhost" || hostname.endsWith(".localhost");
            if (
                isLocalSubdomain &&
                (!tenantSubdomain || hostname === `${tenantSubdomain}.localhost` || hostname === "localhost")
            ) {
                return ["", "5173", "5174", "3000", "4173"].includes(parsed.port);
            }
        }

        if (tenantSubdomain) {
            if (hostname === `${tenantSubdomain}.${normalizedBase}`) {
                return parsed.port === "";
            }
        } else if (hostname === normalizedBase || hostname.endsWith(`.${normalizedBase}`)) {
            if (!isProduction || parsed.port === "") {
                return true;
            }
        }
    }

    return false;
};

/**
 * Validates server-side Stripe redirect/return URL configuration against trusted
 * frontend origins. Always raises a 503 server configuration error rather than a
 * 400 client error because redirect URLs come strictly from server env.
 */
function assertTrustedRedirectUrl(urlString, fieldName, envSource = env, options = {}) {
    if (typeof urlString !== "string" || !urlString.trim()) {
        throw createStripeIntegrationError(
            503,
            "BILLING_INVALID_REDIRECT_URL",
            `${fieldName} server redirect URL is not configured`
        );
    }

    const trimmed = urlString.trim();
    if (!isTrustedFrontendUrl(trimmed, envSource, options)) {
        throw createStripeIntegrationError(
            503,
            "BILLING_INVALID_REDIRECT_URL",
            `${fieldName} server redirect URL configuration is not permitted`
        );
    }

    return trimmed;
}

const buildFallbackTenantOrigin = (tenant, envSource = env) => {
    const trustedOrigins = parseTrustedOrigins(envSource);
    const primaryOrigin = trustedOrigins[0];
    const protocol = primaryOrigin ? primaryOrigin.protocol : "http:";
    const subdomainPrefix =
        typeof tenant?.subdomain === "string" && tenant.subdomain.trim()
            ? `${tenant.subdomain.trim().toLowerCase()}.`
            : "";

    if (primaryOrigin) {
        const host = primaryOrigin.hostname.toLowerCase();
        const portSuffix = primaryOrigin.port ? `:${primaryOrigin.port}` : "";

        if (host === "localhost" || host.endsWith(".localhost")) {
            return `${protocol}//${subdomainPrefix}localhost${portSuffix || ":5173"}`;
        }

        const baseDomains = Array.isArray(envSource?.TENANT_BASE_DOMAINS)
            ? envSource.TENANT_BASE_DOMAINS
            : ["tenantos.com", "localhost"];
        const matchedBase = baseDomains
            .map((domain) => String(domain || "").trim().toLowerCase())
            .filter(Boolean)
            .find((domain) => host === domain || host.endsWith(`.${domain}`));

        if (matchedBase && subdomainPrefix) {
            return `${protocol}//${subdomainPrefix}${matchedBase}${portSuffix}`;
        }

        return primaryOrigin.origin;
    }

    return `http://${subdomainPrefix}localhost:5173`;
};

const resolveConfiguredUrl = ({ envKey, fallbackPath, tenant, envSource = env }) => {
    const rawConfigured = getEnvValue(envSource, envKey);
    if (rawConfigured) {
        const expanded = typeof tenant?.subdomain === "string"
            ? rawConfigured.replace(/\{TENANT_SUBDOMAIN\}/g, tenant.subdomain.trim().toLowerCase())
            : rawConfigured;
        return assertTrustedRedirectUrl(expanded, envKey, envSource, { tenant });
    }

    const nodeEnv = getEnvValue(envSource, "NODE_ENV", "development").toLowerCase();
    if (nodeEnv === "production") {
        throw createStripeIntegrationError(
            503,
            "BILLING_STRIPE_NOT_CONFIGURED",
            `${envKey} is required in production`
        );
    }

    const fallbackUrl = `${buildFallbackTenantOrigin(tenant, envSource)}${fallbackPath}`;
    return assertTrustedRedirectUrl(fallbackUrl, envKey, envSource, { tenant });
};

function resolveCheckoutUrls(tenant, envSource = env) {
    return {
        successUrl: resolveConfiguredUrl({
            envKey: "STRIPE_SUCCESS_URL",
            fallbackPath: "/billing?checkout=success&session_id={CHECKOUT_SESSION_ID}",
            tenant,
            envSource
        }),
        cancelUrl: resolveConfiguredUrl({
            envKey: "STRIPE_CANCEL_URL",
            fallbackPath: "/billing?checkout=cancelled",
            tenant,
            envSource
        })
    };
}

function resolvePortalReturnUrl(tenant, envSource = env) {
    return resolveConfiguredUrl({
        envKey: "STRIPE_PORTAL_RETURN_URL",
        fallbackPath: "/billing",
        tenant,
        envSource
    });
}

const appendFormValue = (params, prefix, value) => {
    if (value === undefined || value === null) {
        return;
    }

    if (Array.isArray(value)) {
        value.forEach((item, index) => {
            appendFormValue(params, `${prefix}[${index}]`, item);
        });
        return;
    }

    if (typeof value === "object") {
        for (const [key, nestedValue] of Object.entries(value)) {
            appendFormValue(params, `${prefix}[${key}]`, nestedValue);
        }
        return;
    }

    params.append(prefix, String(value));
};

const encodeStripeFormBody = (payload) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(payload || {})) {
        appendFormValue(params, key, value);
    }
    return params.toString();
};

/**
 * Creates a Stripe API client instance bound to server configuration or
 * injected test transport.
 *
 * @param {object} [options]
 * @param {object} [options.env]
 * @param {Function} [options.fetchImpl]
 */
function createStripeClient(options = {}) {
    const envSource = options.env || env;
    const fetchImpl = options.fetchImpl || globalThis.fetch;

    const postForm = async (path, payload, { idempotencyKey } = {}) => {
        const secretKey = getStripeSecretKey(envSource);
        if (typeof fetchImpl !== "function") {
            throw createStripeIntegrationError(
                503,
                "BILLING_STRIPE_UNAVAILABLE",
                "HTTP transport unavailable for billing provider"
            );
        }

        const baseUrl = getEnvValue(
            envSource,
            "STRIPE_API_BASE_URL",
            DEFAULT_STRIPE_API_BASE_URL
        ).replace(/\/+$/, "");

        const stripeVersion = getEnvValue(
            envSource,
            "STRIPE_API_VERSION",
            DEFAULT_STRIPE_API_VERSION
        );

        const timeoutMs = Number.isInteger(envSource?.STRIPE_TIMEOUT_MS)
            ? envSource.STRIPE_TIMEOUT_MS
            : 10000;

        const headers = {
            Authorization: `Bearer ${secretKey}`,
            "Content-Type": "application/x-www-form-urlencoded",
            "Stripe-Version": stripeVersion
        };

        if (idempotencyKey) {
            headers["Idempotency-Key"] = idempotencyKey;
        }

        let response;
        try {
            response = await fetchImpl(`${baseUrl}${path}`, {
                method: "POST",
                headers,
                body: encodeStripeFormBody(payload),
                signal:
                    typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
                        ? AbortSignal.timeout(timeoutMs)
                        : undefined
            });
        } catch {
            throw createStripeIntegrationError(
                503,
                "BILLING_STRIPE_UNAVAILABLE",
                "Unable to reach billing provider"
            );
        }

        let parsedBody = null;
        try {
            parsedBody = await response.json();
        } catch {
            parsedBody = null;
        }

        if (!response.ok) {
            const statusCode = response.status >= 400 && response.status < 500 ? 502 : 503;
            throw createStripeIntegrationError(
                statusCode,
                "BILLING_STRIPE_UNAVAILABLE",
                "Billing provider request could not be completed"
            );
        }

        return parsedBody;
    };

    return {
        async createCustomer({ tenantId, subdomain, billingEmail, idempotencyKey }) {
            // Keep parameters strictly tenant-level and deterministic so retries
            // across different admin users/instances never trigger Stripe idempotency mismatches.
            const payload = {
                name: tenantId,
                metadata: {
                    tenantId,
                    subdomain: subdomain || ""
                }
            };

            if (typeof billingEmail === "string" && billingEmail.trim()) {
                payload.email = billingEmail.trim();
            }

            const customer = await postForm("/v1/customers", payload, {
                idempotencyKey: idempotencyKey || `tenantos_customer_${tenantId}`
            });

            if (!customer || typeof customer.id !== "string" || !customer.id.trim()) {
                throw createStripeIntegrationError(
                    503,
                    "BILLING_STRIPE_UNAVAILABLE",
                    "Invalid customer response from billing provider"
                );
            }

            return {
                id: customer.id.trim()
            };
        },

        async createCheckoutSession({
            customerId,
            priceId,
            metered = true,
            tenantId,
            subdomain,
            successUrl,
            cancelUrl,
            idempotencyKey
        }) {
            const lineItem = {
                price: priceId
            };
            if (!metered) {
                lineItem.quantity = 1;
            }

            const payload = {
                mode: "subscription",
                customer: customerId,
                client_reference_id: tenantId,
                success_url: successUrl,
                cancel_url: cancelUrl,
                line_items: [lineItem],
                metadata: {
                    tenantId,
                    subdomain: subdomain || ""
                },
                subscription_data: {
                    metadata: {
                        tenantId,
                        subdomain: subdomain || ""
                    }
                }
            };

            const session = await postForm("/v1/checkout/sessions", payload, {
                idempotencyKey: idempotencyKey || crypto.randomUUID()
            });

            if (!session || typeof session.id !== "string" || typeof session.url !== "string") {
                throw createStripeIntegrationError(
                    503,
                    "BILLING_STRIPE_UNAVAILABLE",
                    "Invalid checkout session response from billing provider"
                );
            }

            return {
                id: session.id,
                url: session.url
            };
        },

        async createBillingPortalSession({ customerId, returnUrl, idempotencyKey }) {
            const session = await postForm(
                "/v1/billing_portal/sessions",
                {
                    customer: customerId,
                    return_url: returnUrl
                },
                {
                    idempotencyKey: idempotencyKey || crypto.randomUUID()
                }
            );

            if (!session || typeof session.id !== "string" || typeof session.url !== "string") {
                throw createStripeIntegrationError(
                    503,
                    "BILLING_STRIPE_UNAVAILABLE",
                    "Invalid portal session response from billing provider"
                );
            }

            return {
                id: session.id,
                url: session.url
            };
        }
    };
}

module.exports = {
    DEFAULT_STRIPE_API_VERSION,
    createStripeClient,
    getStripeSecretKey,
    assertTrustedRedirectUrl,
    resolveCheckoutUrls,
    resolvePortalReturnUrl,
    encodeStripeFormBody
};
