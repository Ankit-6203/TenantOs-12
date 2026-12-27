const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const {
    createStripeClient,
    assertTrustedRedirectUrl,
    resolveCheckoutUrls,
    resolvePortalReturnUrl,
    DEFAULT_STRIPE_API_VERSION
} = require("../../services/stripe.service");
const {
    ensureTenantStripeCustomer
} = require("../../services/tenantBillingStore.service");
const {
    getSubscriptionStatus,
    createCheckoutSessionForTenant,
    createPortalSessionForTenant
} = require("../../services/billing.service");

function createMockBillingConnection(initialRecords = [], options = {}) {
    const store = new Map(
        initialRecords.map((record) => [
            record.tenantId,
            { ...record }
        ])
    );

    const conn = mongoose.createConnection();

    Object.defineProperty(conn, "readyState", {
        value: 1,
        configurable: true
    });

    Object.defineProperty(conn, "name", {
        value: "tenantos_master",
        configurable: true
    });

    const defaultIndexes = [
        { key: { _id: 1 } },
        { key: { tenantId: 1 }, unique: true }
    ];

    const indexesList =
        options.indexes !== undefined
            ? options.indexes
            : defaultIndexes;

    conn.collection = (name) => {
        if (name !== "tenant_billing") {
            throw new Error(
                `Unexpected collection lookup: ${name}`
            );
        }

        const handle = {
            findOne: async (query) => {
                const match = store.get(query.tenantId);

                return match ? { ...match } : null;
            },

            updateOne: async (filter, update, opts = {}) => {
                if (typeof options.onUpdateOne === "function") {
                    await options.onUpdateOne(
                        filter,
                        update,
                        opts,
                        store
                    );
                }

                const current = store.get(filter.tenantId);

                if (!current) {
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

                    store.set(filter.tenantId, created);

                    return {
                        matchedCount: 0,
                        upsertedCount: 1
                    };
                }

                if (filter.$or && current.stripeCustomerId) {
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

                const nextDoc = {
                    ...current,
                    ...(update.$set || {})
                };

                store.set(filter.tenantId, nextDoc);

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
                const previous = store.get(filter.tenantId);

                const previousDocument = previous
                    ? { ...previous }
                    : null;

                const result = await handle.updateOne(
                    filter,
                    update,
                    opts
                );

                const wasModified =
                    result.matchedCount > 0 ||
                    result.upsertedCount > 0;

                if (!wasModified) {
                    return opts.includeResultMetadata
                        ? { value: null, ok: 1 }
                        : null;
                }

                const current = store.get(filter.tenantId);

                const returnAfter =
                    opts.returnDocument === "after" ||
                    opts.returnOriginal === false ||
                    opts.new === true;

                const document = returnAfter
                    ? (current ? { ...current } : null)
                    : previousDocument;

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

        if (indexesList !== null) {
            handle.indexes = async () => indexesList;
        }

        return handle;
    };

    return { conn, store };
}

    

const baseTestEnv = {
    NODE_ENV: "test",
    CLIENT_ORIGIN: "http://localhost:5173",
    TENANT_BASE_DOMAINS: ["tenantos.com", "localhost"],
    STRIPE_SECRET_KEY: "sk_test_mock_secret_key_for_unit_tests",
    STRIPE_PRICE_STARTER: "price_starter_test",
    STRIPE_PRICE_PRO: "price_pro_test",
    STRIPE_PRICE_ENTERPRISE: "price_enterprise_test",
    STRIPE_SUCCESS_URL: "http://{TENANT_SUBDOMAIN}.localhost:5173/billing?checkout=success",
    STRIPE_CANCEL_URL: "http://{TENANT_SUBDOMAIN}.localhost:5173/billing?checkout=cancelled",
    STRIPE_PORTAL_RETURN_URL: "http://{TENANT_SUBDOMAIN}.localhost:5173/billing",
    STRIPE_TIMEOUT_MS: 5000
};

describe("Stripe, TenantBilling Store & Billing Service", () => {
    it("enforces Stripe test-mode keys and returns 503 for invalid server redirect config across HTTP/HTTPS/subdomains", () => {
        const clientWithLiveKey = createStripeClient({
            env: {
                ...baseTestEnv,
                NODE_ENV: "development",
                STRIPE_SECRET_KEY: "sk_live_should_fail"
            },
            fetchImpl: async () => {
                throw new Error("Should not execute fetch");
            }
        });

        assert.rejects(
            () => clientWithLiveKey.createCustomer({ tenantId: "tenant_acme" }),
            (err) => err.statusCode === 503 && err.code === "BILLING_STRIPE_TEST_MODE_REQUIRED"
        );

        // Server misconfiguration MUST fail with 503 (not 400 client error)
        for (const badRedirect of ["", "not-a-url", "https://evil.example.com/steal", "http://acme.localhost:9999/bad"]) {
            assert.throws(
                () => assertTrustedRedirectUrl(badRedirect, "STRIPE_SUCCESS_URL", baseTestEnv, { tenant: { subdomain: "acme" } }),
                (err) => err.statusCode === 503 && err.code === "BILLING_INVALID_REDIRECT_URL"
            );
        }

        // HTTPS trusted origin fallback preserves https: rather than hardcoding http:
        const httpsDevEnv = {
            NODE_ENV: "development",
            CLIENT_ORIGIN: "https://app.tenantos.com",
            TENANT_BASE_DOMAINS: ["tenantos.com"],
            STRIPE_SECRET_KEY: "sk_test_https"
        };
        const httpsUrls = resolveCheckoutUrls({ subdomain: "acme" }, httpsDevEnv);
        assert.ok(httpsUrls.successUrl.startsWith("https://acme.tenantos.com/"));
        assert.ok(resolvePortalReturnUrl({ subdomain: "acme" }, httpsDevEnv).startsWith("https://acme.tenantos.com/"));

        // Production restricts to HTTPS and the authenticated tenant's permitted origin
        const prodEnv = {
            NODE_ENV: "production",
            CLIENT_ORIGIN: "https://app.tenantos.com",
            TENANT_BASE_DOMAINS: ["tenantos.com"],
            STRIPE_SECRET_KEY: "sk_live_prod"
        };
        assert.equal(
            assertTrustedRedirectUrl("https://acme.tenantos.com/billing", "STRIPE_SUCCESS_URL", prodEnv, {
                tenant: { subdomain: "acme" }
            }),
            "https://acme.tenantos.com/billing"
        );
        assert.throws(
            () =>
                assertTrustedRedirectUrl("https://globex.tenantos.com/billing", "STRIPE_SUCCESS_URL", prodEnv, {
                    tenant: { subdomain: "acme" }
                }),
            (err) => err.statusCode === 503 && err.code === "BILLING_INVALID_REDIRECT_URL"
        );
        assert.throws(
            () =>
                assertTrustedRedirectUrl("http://acme.tenantos.com/billing", "STRIPE_SUCCESS_URL", prodEnv, {
                    tenant: { subdomain: "acme" }
                }),
            (err) => err.statusCode === 503 && err.code === "BILLING_INVALID_REDIRECT_URL"
        );
    });

    it("returns none defaults when no tenant_billing record exists and maps active subscription safely", async () => {
        const { conn } = createMockBillingConnection([
            {
                tenantId: "tenant_acme",
                stripeCustomerId: "cus_acme_123",
                stripeSubscriptionId: "sub_acme_456",
                stripePriceId: "price_pro_test",
                subscriptionStatus: "active",
                billingPeriodStart: new Date("2026-12-01T00:00:00.000Z"),
                billingPeriodEnd: new Date("2027-01-01T00:00:00.000Z"),
                updatedAt: new Date("2026-12-10T12:00:00.000Z")
            }
        ]);

        const acmeSub = await getSubscriptionStatus(
            { tenant: { tenantId: "tenant_acme" } },
            { masterConnection: conn, env: baseTestEnv }
        );

        assert.equal(acmeSub.tenantId, "tenant_acme");
        assert.equal(acmeSub.hasCustomer, true);
        assert.equal(acmeSub.hasSubscription, true);
        assert.equal(acmeSub.subscriptionStatus, "active");
        assert.equal(acmeSub.planKey, "pro");
        assert.equal(acmeSub.planName, "Pro");
        assert.equal("stripeCustomerId" in acmeSub, false);

        const globexSub = await getSubscriptionStatus(
            { tenant: { tenantId: "tenant_globex" } },
            { masterConnection: conn, env: baseTestEnv }
        );

        assert.equal(globexSub.hasCustomer, false);
        assert.equal(globexSub.hasSubscription, false);
        assert.equal(globexSub.subscriptionStatus, "none");
        assert.equal(globexSub.planKey, null);
    });

    it("creates customer with deterministic tenant-only parameters across different admins and pins Stripe-Version", async () => {
        const calls = [];
        const fetchImpl = async (url, init) => {
            calls.push({ url, init, params: new URLSearchParams(init.body) });

            if (url.endsWith("/v1/customers")) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({ id: "cus_new_acme_1" })
                };
            }

            if (url.endsWith("/v1/checkout/sessions")) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        id: "cs_test_123",
                        url: "https://checkout.stripe.com/c/pay/cs_test_123"
                    })
                };
            }

            throw new Error(`Unexpected URL: ${url}`);
        };

        const { conn: connA, store } = createMockBillingConnection([]);
        const { conn: connB } = createMockBillingConnection([]);
        const stripeClient = createStripeClient({ env: baseTestEnv, fetchImpl });

        await createCheckoutSessionForTenant(
            {
                tenant: { tenantId: "tenant_acme", subdomain: "acme" },
                user: { email: "admin-a@acme.test" },
                planKey: "pro"
            },
            { masterConnection: connA, env: baseTestEnv, stripeClient }
        );

        // Retried from a second instance by a different admin user -> identical customer body & idempotency key
        await createCheckoutSessionForTenant(
            {
                tenant: { tenantId: "tenant_acme", subdomain: "acme" },
                user: { email: "admin-b@acme.test" },
                planKey: "pro"
            },
            { masterConnection: connB, env: baseTestEnv, stripeClient }
        );

        const customerCallA = calls[0];
        const customerCallB = calls[2];
        assert.equal(customerCallA.init.headers["Stripe-Version"], DEFAULT_STRIPE_API_VERSION);
        assert.equal(customerCallA.init.headers["Idempotency-Key"], "tenantos_customer_tenant_acme");
        assert.equal(customerCallB.init.headers["Idempotency-Key"], "tenantos_customer_tenant_acme");
        assert.equal(customerCallA.init.body, customerCallB.init.body);
        assert.equal(customerCallA.params.get("email"), null);
        assert.equal(customerCallA.params.get("name"), "tenant_acme");
        assert.equal(calls[1].params.get("line_items[0][quantity]"), null);
        assert.equal(store.get("tenant_acme").stripeCustomerId, "cus_new_acme_1");
    });

    it("fails safely when unique tenantId index is missing, recovers on E11000 races, and never overwrites persisted stripeCustomerId", async () => {
        const { conn: unindexedConn } = createMockBillingConnection([], {
            indexes: [{ key: { _id: 1 } }]
        });

        await assert.rejects(
            () =>
                ensureTenantStripeCustomer(
                    { tenantId: "tenant_acme", stripeCustomerId: "cus_acme_1" },
                    { masterConnection: unindexedConn }
                ),
            (err) => err.statusCode === 503 && err.code === "BILLING_DATABASE_INDEX_REQUIRED"
        );

        // Simulate cross-instance E11000 duplicate-key race where another instance inserted first
        const { conn: racedConn } = createMockBillingConnection([], {
            onUpdateOne: async (filter, _update, _opts, map) => {
                map.set(filter.tenantId, {
                    tenantId: filter.tenantId,
                    stripeCustomerId: "cus_winner_instance_1",
                    subscriptionStatus: "none"
                });
                const dupErr = new Error("E11000 duplicate key error collection: tenantos_master.tenant_billing");
                dupErr.code = 11000;
                throw dupErr;
            }
        });

        const recovered = await ensureTenantStripeCustomer(
            { tenantId: "tenant_acme", stripeCustomerId: "cus_loser_instance_2" },
            { masterConnection: racedConn }
        );
        assert.equal(recovered.stripeCustomerId, "cus_winner_instance_1");

        // Conflicting write never overwrites existing persisted stripeCustomerId
        const { conn: existingConn, store } = createMockBillingConnection([
            {
                tenantId: "tenant_acme",
                stripeCustomerId: "cus_original_authoritative",
                subscriptionStatus: "none"
            }
        ]);
        const kept = await ensureTenantStripeCustomer(
            { tenantId: "tenant_acme", stripeCustomerId: "cus_conflicting_value" },
            { masterConnection: existingConn }
        );
        assert.equal(kept.stripeCustomerId, "cus_original_authoritative");
        assert.equal(store.get("tenant_acme").stripeCustomerId, "cus_original_authoritative");
    });

    it("serializes concurrent checkout calls for the same tenant to prevent duplicate Stripe customer creation", async () => {
        let customerCreations = 0;
        const { conn } = createMockBillingConnection([]);
        const stripeClient = {
            createCustomer: async ({ tenantId }) => {
                customerCreations += 1;
                await new Promise((resolve) => setTimeout(resolve, 25));
                return { id: `cus_single_${tenantId}` };
            },
            createCheckoutSession: async ({ customerId }) => ({
                id: `cs_${customerId}_${Math.random().toString(36).slice(2, 6)}`,
                url: "https://checkout.stripe.com/c/pay/test"
            })
        };

        const [first, second] = await Promise.all([
            createCheckoutSessionForTenant(
                { tenant: { tenantId: "tenant_acme", subdomain: "acme" }, planKey: "starter" },
                { masterConnection: conn, env: baseTestEnv, stripeClient }
            ),
            createCheckoutSessionForTenant(
                { tenant: { tenantId: "tenant_acme", subdomain: "acme" }, planKey: "pro" },
                { masterConnection: conn, env: baseTestEnv, stripeClient }
            )
        ]);

        assert.equal(customerCreations, 1);
        assert.ok(first.url);
        assert.ok(second.url);
    });

    it("enforces checkout protection across all Stripe subscription states", async () => {
        const stripeClient = {
            createCustomer: async () => {
                throw new Error("Should not create new customer when customer exists");
            },
            createCheckoutSession: async ({ customerId }) => ({
                id: "cs_resub_123",
                url: `https://checkout.stripe.com/c/pay/${customerId}`
            })
        };

        for (const liveStatus of ["active", "trialing"]) {
            const { conn } = createMockBillingConnection([
                {
                    tenantId: "tenant_acme",
                    stripeCustomerId: "cus_acme_1",
                    stripeSubscriptionId: "sub_acme_1",
                    subscriptionStatus: liveStatus
                }
            ]);

            await assert.rejects(
                () =>
                    createCheckoutSessionForTenant(
                        { tenant: { tenantId: "tenant_acme", subdomain: "acme" }, planKey: "pro" },
                        { masterConnection: conn, env: baseTestEnv, stripeClient }
                    ),
                (err) => err.statusCode === 409 && err.code === "BILLING_SUBSCRIPTION_ALREADY_ACTIVE"
            );
        }

        for (const recoverableStatus of ["past_due", "unpaid", "incomplete", "paused"]) {
            const { conn } = createMockBillingConnection([
                {
                    tenantId: "tenant_acme",
                    stripeCustomerId: "cus_acme_1",
                    stripeSubscriptionId: "sub_acme_1",
                    subscriptionStatus: recoverableStatus
                }
            ]);

            await assert.rejects(
                () =>
                    createCheckoutSessionForTenant(
                        { tenant: { tenantId: "tenant_acme", subdomain: "acme" }, planKey: "pro" },
                        { masterConnection: conn, env: baseTestEnv, stripeClient }
                    ),
                (err) => err.statusCode === 409 && err.code === "BILLING_SUBSCRIPTION_REQUIRES_PORTAL"
            );
        }

        for (const terminatedStatus of ["canceled", "incomplete_expired", "none"]) {
            const { conn } = createMockBillingConnection([
                {
                    tenantId: "tenant_acme",
                    stripeCustomerId: "cus_acme_1",
                    stripeSubscriptionId: terminatedStatus === "none" ? null : "sub_old_1",
                    subscriptionStatus: terminatedStatus
                }
            ]);

            const session = await createCheckoutSessionForTenant(
                { tenant: { tenantId: "tenant_acme", subdomain: "acme" }, planKey: "pro" },
                { masterConnection: conn, env: baseTestEnv, stripeClient }
            );
            assert.equal(session.sessionId, "cs_resub_123");
        }
    });

    it("rejects invalid plans, missing server price configuration, and leaks no Stripe secret on network error", async () => {
        const { conn } = createMockBillingConnection([]);

        await assert.rejects(
            () =>
                createCheckoutSessionForTenant(
                    { tenant: { tenantId: "tenant_acme", subdomain: "acme" }, planKey: "gold" },
                    { masterConnection: conn, env: baseTestEnv }
                ),
            (err) => err.statusCode === 400 && err.code === "BILLING_INVALID_PLAN"
        );

        await assert.rejects(
            () =>
                createCheckoutSessionForTenant(
                    { tenant: { tenantId: "tenant_acme", subdomain: "acme" }, planKey: "starter" },
                    {
                        masterConnection: conn,
                        env: { ...baseTestEnv, STRIPE_PRICE_STARTER: "" }
                    }
                ),
            (err) => err.statusCode === 503 && err.code === "BILLING_PLAN_NOT_CONFIGURED"
        );

        const secretKey = "sk_test_super_sensitive_token_999";
        const failingStripeClient = createStripeClient({
            env: { ...baseTestEnv, STRIPE_SECRET_KEY: secretKey },
            fetchImpl: async () => {
                throw new Error(`network failure using ${secretKey}`);
            }
        });

        await assert.rejects(
            () =>
                createCheckoutSessionForTenant(
                    { tenant: { tenantId: "tenant_acme", subdomain: "acme" }, planKey: "starter" },
                    { masterConnection: conn, env: baseTestEnv, stripeClient: failingStripeClient }
                ),
            (err) =>
                err.statusCode === 503 &&
                err.code === "BILLING_STRIPE_UNAVAILABLE" &&
                !err.message.includes(secretKey)
        );
    });

    it("requires existing Stripe customer before creating a Billing Portal session", async () => {
        const { conn } = createMockBillingConnection([
            {
                tenantId: "tenant_acme",
                stripeCustomerId: "cus_acme_portal"
            }
        ]);

        const fetchImpl = async (url, init) => {
            const params = new URLSearchParams(init.body);
            assert.ok(url.endsWith("/v1/billing_portal/sessions"));
            assert.equal(params.get("customer"), "cus_acme_portal");
            assert.equal(params.get("return_url"), "http://acme.localhost:5173/billing");
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    id: "bps_test_123",
                    url: "https://billing.stripe.com/p/session/test_123"
                })
            };
        };

        const stripeClient = createStripeClient({ env: baseTestEnv, fetchImpl });

        const portal = await createPortalSessionForTenant(
            { tenant: { tenantId: "tenant_acme", subdomain: "acme" } },
            { masterConnection: conn, env: baseTestEnv, stripeClient }
        );
        assert.equal(portal.sessionId, "bps_test_123");
        assert.equal(portal.url, "https://billing.stripe.com/p/session/test_123");

        await assert.rejects(
            () =>
                createPortalSessionForTenant(
                    { tenant: { tenantId: "tenant_globex", subdomain: "globex" } },
                    { masterConnection: conn, env: baseTestEnv, stripeClient }
                ),
            (err) => err.statusCode === 404 && err.code === "BILLING_CUSTOMER_NOT_FOUND"
        );
    });
});
