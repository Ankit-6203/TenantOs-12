const { describe, it, before, after, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const crypto = require("node:crypto");
const mongoose = require("mongoose");

process.env.NODE_ENV = "test";
process.env.TENANT_HOST_SOURCE = "header";
process.env.TENANT_BASE_DOMAIN = "tenantos.com";
if (!process.env.JWT_ACCESS_SECRET) {
    process.env.JWT_ACCESS_SECRET = crypto.randomBytes(32).toString("hex");
}

const env = require("../../config/env");
const Tenant = require("../../models/Tenant");
const UserSchema = require("../../models/User");
const RoleSchema = require("../../models/Role");
const FeatureFlagSchema = require("../../models/FeatureFlag");
const TenantUsageSchema = require("../../models/TenantUsage");
const tenantConnectionManager = require("../../config/tenantConnectionManager");
const { generateAccessToken } = require("../../utils/token");
const { USAGE_METRICS, USAGE_SYNC_STATUS } = require("../../constants/billing");
const { app } = require("../../server");

function createMockConnection(dbName) {
    const conn = mongoose.createConnection();
    Object.defineProperty(conn, "readyState", { value: 1, configurable: true });
    Object.defineProperty(conn, "name", { value: dbName, configurable: true });
    return conn;
}

function attachTenantRbacMocks(conn, { users = [], roles = [], features = [] }) {
    const User = conn.models.User || conn.model("User", UserSchema);
    const Role = conn.models.Role || conn.model("Role", RoleSchema);
    const FeatureFlag = conn.models.FeatureFlag || conn.model("FeatureFlag", FeatureFlagSchema);

    User.findById = (id) => {
        const user = users.find((u) => String(u._id) === String(id)) || null;
        return {
            select: () => ({
                lean: async () => user,
                then: (resolve, reject) => Promise.resolve(user).then(resolve, reject)
            })
        };
    };

    Role.findById = (id) => {
        const role = roles.find((r) => String(r._id) === String(id)) || null;
        return {
            select: () => ({
                lean: async () => role,
                then: (resolve, reject) => Promise.resolve(role).then(resolve, reject)
            }),
            lean: async () => role
        };
    };

    FeatureFlag.findOne = (query = {}) => {
        const flag = features.find((f) => f.key === query.key) || null;
        return {
            select: () => ({
                lean: async () => flag,
                then: (resolve, reject) => Promise.resolve(flag).then(resolve, reject)
            }),
            lean: async () => flag,
            then: (resolve, reject) => Promise.resolve(flag).then(resolve, reject)
        };
    };
}

function sendHttpRequest({ baseUrl, method, path, headers = {}, body }) {
    return new Promise((resolve, reject) => {
        const targetUrl = new URL(path, baseUrl);
        const payload = body === undefined ? null : JSON.stringify(body);
        const requestHeaders = { ...headers };
        if (payload !== null) {
            requestHeaders["Content-Type"] = "application/json";
            requestHeaders["Content-Length"] = Buffer.byteLength(payload);
        }

        const req = http.request(
            targetUrl,
            {
                method,
                headers: requestHeaders
            },
            (res) => {
                let raw = "";
                res.setEncoding("utf8");
                res.on("data", (chunk) => {
                    raw += chunk;
                });
                res.on("end", () => {
                    let parsed = null;
                    try {
                        parsed = raw ? JSON.parse(raw) : null;
                    } catch {
                        parsed = { raw };
                    }
                    resolve({ status: res.statusCode, body: parsed });
                });
            }
        );

        req.on("error", reject);
        if (payload !== null) {
            req.write(payload);
        }
        req.end();
    });
}

describe("Billing Routes Integration (/api/billing)", () => {
    let server;
    let baseUrl;

    const origTenantFindOne = Tenant.findOne;
    const origGetTenantConnection = tenantConnectionManager.getTenantConnection;
    const origMasterReadyDesc = Object.getOwnPropertyDescriptor(mongoose.connection, "readyState");
    const origMasterNameDesc = Object.getOwnPropertyDescriptor(mongoose.connection, "name");
    const origMasterCollection = mongoose.connection.collection;
    const origFetch = globalThis.fetch;

    const savedEnv = {
        STRIPE_SECRET_KEY: env.STRIPE_SECRET_KEY,
        STRIPE_PRICE_STARTER: env.STRIPE_PRICE_STARTER,
        STRIPE_PRICE_PRO: env.STRIPE_PRICE_PRO,
        STRIPE_PRICE_ENTERPRISE: env.STRIPE_PRICE_ENTERPRISE,
        STRIPE_SUCCESS_URL: env.STRIPE_SUCCESS_URL,
        STRIPE_CANCEL_URL: env.STRIPE_CANCEL_URL,
        STRIPE_PORTAL_RETURN_URL: env.STRIPE_PORTAL_RETURN_URL
    };

    const acmeTenant = {
        tenantId: "tenant_acme",
        companyName: "Acme Corp",
        subdomain: "acme",
        databaseName: "tenantos_acme",
        status: "active"
    };

    const globexTenant = {
        tenantId: "tenant_globex",
        companyName: "Globex Corp",
        subdomain: "globex",
        databaseName: "tenantos_globex",
        status: "active"
    };

    const adminRoleId = new mongoose.Types.ObjectId();
    const billingViewerRoleId = new mongoose.Types.ObjectId();
    const regularViewerRoleId = new mongoose.Types.ObjectId();

    const adminUserId = new mongoose.Types.ObjectId();
    const billingViewerUserId = new mongoose.Types.ObjectId();
    const regularViewerUserId = new mongoose.Types.ObjectId();

    let acmeFeatures;
    let billingStore;
    let usageDocs;
    let usageUpdateCalls;
    let stripeFetchCalls;

    before(async () => {
        server = http.createServer(app);
        await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
        const address = server.address();
        baseUrl = `http://127.0.0.1:${address.port}`;
    });

    after(async () => {
        await new Promise((resolve) => server.close(resolve));
    });

    beforeEach(() => {
        acmeFeatures = [{ key: "metered_billing", enabled: true }];
        billingStore = new Map();
        usageUpdateCalls = 0;
        stripeFetchCalls = [];

        usageDocs = [
            {
                tenantId: "tenant_acme",
                metric: USAGE_METRICS.API_REQUESTS,
                periodStart: new Date("2026-12-01T00:00:00.000Z"),
                quantity: 42,
                syncStatus: "synced",
                updatedAt: new Date("2026-12-01T23:00:00.000Z")
            },
            {
                tenantId: "tenant_acme",
                metric: USAGE_METRICS.API_REQUESTS,
                periodStart: new Date("2026-12-02T00:00:00.000Z"),
                quantity: 18,
                syncStatus: "pending",
                updatedAt: new Date("2026-12-02T18:00:00.000Z")
            },
            {
                tenantId: "tenant_globex",
                metric: USAGE_METRICS.API_REQUESTS,
                periodStart: new Date("2026-12-01T00:00:00.000Z"),
                quantity: 9001,
                syncStatus: "pending",
                updatedAt: new Date("2026-12-01T20:00:00.000Z")
            }
        ];

        Object.defineProperty(mongoose.connection, "readyState", { value: 1, configurable: true });
        Object.defineProperty(mongoose.connection, "name", { value: "tenantos_master", configurable: true });

        const TenantUsage =
            mongoose.connection.models.TenantUsage ||
            mongoose.connection.model("TenantUsage", TenantUsageSchema);

        TenantUsage.updateOne = async () => {
            usageUpdateCalls += 1;
            return { acknowledged: true };
        };

        TenantUsage.aggregate = async (pipeline) => {
            const match = pipeline.find((s) => s.$match)?.$match || {};
            const group = pipeline.find((s) => s.$group)?.$group || {};

            const filtered = usageDocs.filter((doc) => {
                if (match.tenantId && doc.tenantId !== match.tenantId) return false;
                if (match.metric && doc.metric !== match.metric) return false;
                if (match.periodStart) {
                    const ts = new Date(doc.periodStart).getTime();
                    if (match.periodStart.$gte && ts < new Date(match.periodStart.$gte).getTime()) return false;
                    if (match.periodStart.$lt && ts >= new Date(match.periodStart.$lt).getTime()) return false;
                }
                return true;
            });

            if (group._id === null) {
                if (filtered.length === 0) return [];
                let totalQuantity = 0;
                let pendingQuantity = 0;
                let processingQuantity = 0;
                let syncedQuantity = 0;
                let failedQuantity = 0;
                let lastRecordedAt = filtered[0].updatedAt;

                for (const d of filtered) {
                    totalQuantity += d.quantity;
                    if (d.syncStatus === USAGE_SYNC_STATUS.PENDING) pendingQuantity += d.quantity;
                    else if (d.syncStatus === USAGE_SYNC_STATUS.PROCESSING) processingQuantity += d.quantity;
                    else if (d.syncStatus === USAGE_SYNC_STATUS.SYNCED) syncedQuantity += d.quantity;
                    else if (d.syncStatus === USAGE_SYNC_STATUS.FAILED) failedQuantity += d.quantity;
                    if (d.updatedAt > lastRecordedAt) lastRecordedAt = d.updatedAt;
                }

                return [
                    {
                        _id: null,
                        totalQuantity,
                        daysWithUsage: filtered.length,
                        pendingQuantity,
                        processingQuantity,
                        syncedQuantity,
                        failedQuantity,
                        lastRecordedAt
                    }
                ];
            }

            const byDay = new Map();
            for (const doc of filtered) {
                const dateKey = new Date(doc.periodStart).toISOString().slice(0, 10);
                const curr = byDay.get(dateKey) || {
                    _id: dateKey,
                    quantity: 0,
                    syncStatuses: new Set(),
                    lastRecordedAt: doc.updatedAt
                };
                curr.quantity += doc.quantity;
                curr.syncStatuses.add(doc.syncStatus);
                if (doc.updatedAt > curr.lastRecordedAt) {
                    curr.lastRecordedAt = doc.updatedAt;
                }
                byDay.set(dateKey, curr);
            }

            return Array.from(byDay.values())
                .map((row) => ({
                    ...row,
                    syncStatuses: Array.from(row.syncStatuses)
                }))
                .sort((a, b) => a._id.localeCompare(b._id));
        };

        mongoose.connection.collection = (name) => {
    if (name !== "tenant_billing") {
        throw new Error(
            `Unexpected master collection access: ${name}`
        );
    }

    const handle = {
        indexes: async () => [
            { key: { _id: 1 } },
            { key: { tenantId: 1 }, unique: true }
        ],

        findOne: async (query) => {
            const doc = billingStore.get(query.tenantId);

            return doc ? { ...doc } : null;
        },

        updateOne: async (filter, update, opts = {}) => {
            const existing = billingStore.get(filter.tenantId);

            if (!existing) {
                if (!opts.upsert) {
                    return {
                        matchedCount: 0,
                        modifiedCount: 0
                    };
                }

                const created = {
                    ...(update.$setOnInsert || {}),
                    ...(update.$set || {})
                };

                billingStore.set(filter.tenantId, created);

                return {
                    matchedCount: 0,
                    upsertedCount: 1
                };
            }

            // Preserve an existing Stripe customer mapping.
            if (filter.$or && existing.stripeCustomerId) {
                if (opts.upsert) {
                    const error = new Error(
                        "Duplicate tenant billing record"
                    );

                    error.code = 11000;
                    error.keyPattern = { tenantId: 1 };

                    throw error;
                }

                return {
                    matchedCount: 0,
                    modifiedCount: 0
                };
            }

            billingStore.set(filter.tenantId, {
                ...existing,
                ...(update.$set || {})
            });

            return {
                matchedCount: 1,
                modifiedCount: 1
            };
        },

        findOneAndUpdate: async (
            filter,
            update,
            opts = {}
        ) => {
            const existing = billingStore.get(filter.tenantId);

            const previous = existing
                ? { ...existing }
                : null;

            const result = await handle.updateOne(
                filter,
                update,
                opts
            );

            const matched =
                result.matchedCount > 0 ||
                result.upsertedCount > 0;

            if (!matched) {
                return opts.includeResultMetadata
                    ? { value: null, ok: 1 }
                    : null;
            }

            const current = billingStore.get(filter.tenantId);

            const returnAfter =
                opts.returnDocument === "after" ||
                opts.returnOriginal === false ||
                opts.new === true;

            const document = returnAfter
                ? (current ? { ...current } : null)
                : previous;

            if (opts.includeResultMetadata) {
                return {
                    value: document,
                    ok: 1,
                    lastErrorObject: {
                        updatedExisting:
                            result.matchedCount > 0
                    }
                };
            }

            return document;
        }
    };

    return handle;
};

        Tenant.findOne = (query = {}) => ({
            select: () => ({
                lean: async () => {
                    if (query.subdomain === "acme") return { ...acmeTenant };
                    if (query.subdomain === "globex") return { ...globexTenant };
                    return null;
                }
            }),
            lean: async () => {
                if (query.subdomain === "acme") return { ...acmeTenant };
                if (query.subdomain === "globex") return { ...globexTenant };
                return null;
            }
        });

        const acmeConn = createMockConnection("tenantos_acme");
        attachTenantRbacMocks(acmeConn, {
            users: [
                {
                    _id: adminUserId,
                    email: "admin@acme.test",
                    status: "active",
                    roleId: adminRoleId
                },
                {
                    _id: billingViewerUserId,
                    email: "finance@acme.test",
                    status: "active",
                    roleId: billingViewerRoleId
                },
                {
                    _id: regularViewerUserId,
                    email: "viewer@acme.test",
                    status: "active",
                    roleId: regularViewerRoleId
                }
            ],
            roles: [
                {
                    _id: adminRoleId,
                    name: "Admin",
                    slug: "admin",
                    status: "active",
                    permissions: ["billing.view", "billing.manage"]
                },
                {
                    _id: billingViewerRoleId,
                    name: "Finance Viewer",
                    slug: "finance-viewer",
                    status: "active",
                    permissions: ["billing.view"]
                },
                {
                    _id: regularViewerRoleId,
                    name: "Viewer",
                    slug: "viewer",
                    status: "active",
                    permissions: ["dashboard.view"]
                }
            ],
            features: acmeFeatures
        });

        tenantConnectionManager.getTenantConnection = async (tenant) => {
            if (tenant.tenantId === "tenant_acme") {
                return acmeConn;
            }
            return createMockConnection(tenant.databaseName);
        };

        env.STRIPE_SECRET_KEY = "sk_test_mock_route_key";
        env.STRIPE_PRICE_STARTER = "price_starter_test";
        env.STRIPE_PRICE_PRO = "price_pro_test";
        env.STRIPE_PRICE_ENTERPRISE = "price_enterprise_test";
        env.STRIPE_SUCCESS_URL = "http://{TENANT_SUBDOMAIN}.localhost:5173/billing?checkout=success";
        env.STRIPE_CANCEL_URL = "http://{TENANT_SUBDOMAIN}.localhost:5173/billing?checkout=cancelled";
        env.STRIPE_PORTAL_RETURN_URL = "http://{TENANT_SUBDOMAIN}.localhost:5173/billing";

        globalThis.fetch = async (url, init) => {
            stripeFetchCalls.push({ url, init, params: new URLSearchParams(init.body) });

            if (String(url).endsWith("/v1/customers")) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({ id: "cus_acme_route_1" })
                };
            }
            if (String(url).endsWith("/v1/checkout/sessions")) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        id: "cs_route_123",
                        url: "https://checkout.stripe.com/c/pay/cs_route_123"
                    })
                };
            }
            if (String(url).endsWith("/v1/billing_portal/sessions")) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        id: "bps_route_123",
                        url: "https://billing.stripe.com/p/session/bps_route_123"
                    })
                };
            }

            throw new Error(`Unexpected Stripe URL: ${url}`);
        };
    });

    afterEach(() => {
        Tenant.findOne = origTenantFindOne;
        tenantConnectionManager.getTenantConnection = origGetTenantConnection;
        mongoose.connection.collection = origMasterCollection;
        globalThis.fetch = origFetch;

        if (origMasterReadyDesc) {
            Object.defineProperty(mongoose.connection, "readyState", origMasterReadyDesc);
        }
        if (origMasterNameDesc) {
            Object.defineProperty(mongoose.connection, "name", origMasterNameDesc);
        }

        Object.assign(env, savedEnv);
    });

    const signToken = (userId, tenantId = "tenant_acme") =>
        generateAccessToken({
            id: String(userId),
            tenantId,
            role: "admin"
        });

    it("rejects unauthenticated callers and cross-tenant tokens", async () => {
        const unauth = await sendHttpRequest({
            baseUrl,
            method: "GET",
            path: "/api/billing/usage",
            headers: { "X-Tenant-Host": "acme.tenantos.com" }
        });
        assert.equal(unauth.status, 401);

        const crossTenantToken = signToken(adminUserId, "tenant_globex");
        const mismatch = await sendHttpRequest({
            baseUrl,
            method: "GET",
            path: "/api/billing/usage",
            headers: {
                "X-Tenant-Host": "acme.tenantos.com",
                Authorization: `Bearer ${crossTenantToken}`
            }
        });
        assert.equal(mismatch.status, 403);
        assert.equal(mismatch.body.code, "TENANT_MISMATCH");
    });

    it("enforces metered_billing feature flag and dynamic RBAC permissions", async () => {
        const adminToken = signToken(adminUserId);
        const financeViewerToken = signToken(billingViewerUserId);
        const regularViewerToken = signToken(regularViewerUserId);

        // Regular viewer without billing.view -> 403
        const viewerDenied = await sendHttpRequest({
            baseUrl,
            method: "GET",
            path: "/api/billing/usage",
            headers: {
                "X-Tenant-Host": "acme.tenantos.com",
                Authorization: `Bearer ${regularViewerToken}`
            }
        });
        assert.equal(viewerDenied.status, 403);
        assert.equal(viewerDenied.body.code, "FORBIDDEN");

        // Finance viewer has billing.view -> GET endpoints succeed, POST checkout denied
        const usageOk = await sendHttpRequest({
            baseUrl,
            method: "GET",
            path: "/api/billing/usage",
            headers: {
                "X-Tenant-Host": "acme.tenantos.com",
                Authorization: `Bearer ${financeViewerToken}`
            }
        });
        assert.equal(usageOk.status, 200);
        assert.equal(usageOk.body.success, true);

        const checkoutDenied = await sendHttpRequest({
            baseUrl,
            method: "POST",
            path: "/api/billing/checkout-session",
            headers: {
                "X-Tenant-Host": "acme.tenantos.com",
                Authorization: `Bearer ${financeViewerToken}`
            },
            body: { plan: "pro" }
        });
        assert.equal(checkoutDenied.status, 403);
        assert.equal(checkoutDenied.body.code, "FORBIDDEN");

        // Disabling metered_billing feature blocks even admin -> 403 FEATURE_DISABLED
        acmeFeatures[0].enabled = false;
        const featureBlocked = await sendHttpRequest({
            baseUrl,
            method: "GET",
            path: "/api/billing/subscription",
            headers: {
                "X-Tenant-Host": "acme.tenantos.com",
                Authorization: `Bearer ${adminToken}`
            }
        });
        assert.equal(featureBlocked.status, 403);
        assert.equal(featureBlocked.body.code, "FEATURE_DISABLED");
        assert.equal(usageUpdateCalls, 0);
    });

    it("serves GET usage, usage/history, and subscription with strict tenant isolation and zero billable counting", async () => {
        const adminToken = signToken(adminUserId);
        billingStore.set("tenant_acme", {
            tenantId: "tenant_acme",
            stripeCustomerId: "cus_acme_existing",
            stripeSubscriptionId: "sub_acme_existing",
            stripePriceId: "price_pro_test",
            subscriptionStatus: "active",
            billingPeriodStart: new Date("2026-12-01T00:00:00.000Z"),
            billingPeriodEnd: new Date("2027-01-01T00:00:00.000Z")
        });

        const usageRes = await sendHttpRequest({
            baseUrl,
            method: "GET",
            path: "/api/billing/usage",
            headers: {
                "X-Tenant-Host": "acme.tenantos.com",
                Authorization: `Bearer ${adminToken}`
            }
        });
        assert.equal(usageRes.status, 200);
        assert.equal(usageRes.body.data.tenantId, "tenant_acme");
        assert.equal(usageRes.body.data.currentPeriod.quantity, 60);
        assert.equal(usageRes.body.data.periodSource, "tenant_billing");

        const historyRes = await sendHttpRequest({
            baseUrl,
            method: "GET",
            path: "/api/billing/usage/history?from=2026-12-01&to=2026-12-02",
            headers: {
                "X-Tenant-Host": "acme.tenantos.com",
                Authorization: `Bearer ${adminToken}`
            }
        });
        assert.equal(historyRes.status, 200);
        assert.equal(historyRes.body.data.totalQuantity, 60);
        assert.equal(historyRes.body.data.days.length, 2);

        const subRes = await sendHttpRequest({
            baseUrl,
            method: "GET",
            path: "/api/billing/subscription",
            headers: {
                "X-Tenant-Host": "acme.tenantos.com",
                Authorization: `Bearer ${adminToken}`
            }
        });
        assert.equal(subRes.status, 200);
        assert.equal(subRes.body.data.planKey, "pro");
        assert.equal(subRes.body.data.subscriptionStatus, "active");
        assert.equal(usageUpdateCalls, 0);
    });

    it("rejects forbidden override payloads and invalid dates with 400", async () => {
        const adminToken = signToken(adminUserId);

        const spoofCheckout = await sendHttpRequest({
            baseUrl,
            method: "POST",
            path: "/api/billing/checkout-session",
            headers: {
                "X-Tenant-Host": "acme.tenantos.com",
                Authorization: `Bearer ${adminToken}`
            },
            body: { plan: "pro", tenantId: "tenant_globex", priceId: "price_evil" }
        });
        assert.equal(spoofCheckout.status, 400);
        assert.equal(spoofCheckout.body.code, "BILLING_VALIDATION_ERROR");

        const badHistoryDate = await sendHttpRequest({
            baseUrl,
            method: "GET",
            path: "/api/billing/usage/history?from=2026-02-30&to=2026-03-01",
            headers: {
                "X-Tenant-Host": "acme.tenantos.com",
                Authorization: `Bearer ${adminToken}`
            }
        });
        assert.equal(badHistoryDate.status, 400);
        assert.equal(badHistoryDate.body.code, "BILLING_INVALID_DATE_RANGE");
    });

    it("creates checkout-session and portal-session for billing.manage without billable usage tracking", async () => {
        const adminToken = signToken(adminUserId);

        const portalMissing = await sendHttpRequest({
            baseUrl,
            method: "POST",
            path: "/api/billing/portal-session",
            headers: {
                "X-Tenant-Host": "acme.tenantos.com",
                Authorization: `Bearer ${adminToken}`
            },
            body: {}
        });
        assert.equal(portalMissing.status, 404);
        assert.equal(portalMissing.body.code, "BILLING_CUSTOMER_NOT_FOUND");

        const checkoutRes = await sendHttpRequest({
            baseUrl,
            method: "POST",
            path: "/api/billing/checkout-session",
            headers: {
                "X-Tenant-Host": "acme.tenantos.com",
                Authorization: `Bearer ${adminToken}`
            },
            body: { plan: "starter" }
        });
        assert.equal(checkoutRes.status, 201);
        assert.equal(checkoutRes.body.data.sessionId, "cs_route_123");
        assert.equal(checkoutRes.body.data.plan.key, "starter");
        assert.equal(billingStore.get("tenant_acme").stripeCustomerId, "cus_acme_route_1");

        const portalRes = await sendHttpRequest({
            baseUrl,
            method: "POST",
            path: "/api/billing/portal-session",
            headers: {
                "X-Tenant-Host": "acme.tenantos.com",
                Authorization: `Bearer ${adminToken}`
            },
            body: {}
        });
        assert.equal(portalRes.status, 201);
        assert.equal(portalRes.body.data.sessionId, "bps_route_123");
        assert.equal(portalRes.body.data.url, "https://billing.stripe.com/p/session/bps_route_123");
        assert.equal(usageUpdateCalls, 0);
    });

    it("rejects unknown query params on /usage and /subscription, enforces 409 for past_due, and excludes OPTIONS preflight", async () => {
        const adminToken = signToken(adminUserId);

        const extraQueryUsage = await sendHttpRequest({
            baseUrl,
            method: "GET",
            path: "/api/billing/usage?unexpected=1",
            headers: {
                "X-Tenant-Host": "acme.tenantos.com",
                Authorization: `Bearer ${adminToken}`
            }
        });
        assert.equal(extraQueryUsage.status, 400);
        assert.equal(extraQueryUsage.body.code, "BILLING_VALIDATION_ERROR");

        const extraQuerySub = await sendHttpRequest({
            baseUrl,
            method: "GET",
            path: "/api/billing/subscription?unexpected=1",
            headers: {
                "X-Tenant-Host": "acme.tenantos.com",
                Authorization: `Bearer ${adminToken}`
            }
        });
        assert.equal(extraQuerySub.status, 400);
        assert.equal(extraQuerySub.body.code, "BILLING_VALIDATION_ERROR");

        billingStore.set("tenant_acme", {
            tenantId: "tenant_acme",
            stripeCustomerId: "cus_acme_past_due",
            stripeSubscriptionId: "sub_acme_past_due",
            subscriptionStatus: "past_due"
        });
        const pastDueCheckout = await sendHttpRequest({
            baseUrl,
            method: "POST",
            path: "/api/billing/checkout-session",
            headers: {
                "X-Tenant-Host": "acme.tenantos.com",
                Authorization: `Bearer ${adminToken}`
            },
            body: { plan: "pro" }
        });
        assert.equal(pastDueCheckout.status, 409);
        assert.equal(pastDueCheckout.body.code, "BILLING_SUBSCRIPTION_REQUIRES_PORTAL");

        const preflight = await sendHttpRequest({
            baseUrl,
            method: "OPTIONS",
            path: "/api/billing/checkout-session",
            headers: {
                Origin: "http://acme.localhost:5173",
                "Access-Control-Request-Method": "POST"
            }
        });
        assert.equal(preflight.status, 204);
        assert.equal(usageUpdateCalls, 0);
    });
});
