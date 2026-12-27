/**
 * Master database adapter for the `tenant_billing` collection.
 *
 * Member 2 owns the canonical `TenantBilling` Mongoose model definition and
 * `billingModels.js` registry helpers. This adapter delegates to
 * `billingModels.getTenantBillingModel(connection)` when available, otherwise
 * accesses `tenantos_master.tenant_billing` without registering any duplicate
 * Mongoose schema. Multi-instance uniqueness requires Member 2's unique
 * `{ tenantId: 1 }` index to be deployed in MongoDB.
 */

const mongoose = require("mongoose");
const billingModels = require("../utils/billingModels");

const TENANT_BILLING_COLLECTION = "tenant_billing";
const TENANT_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/;
const STRIPE_CUSTOMER_ID_PATTERN = /^cus_[A-Za-z0-9_-]{3,128}$/;

const createBillingStoreError = (statusCode, code, message) => {
    const error = new Error(message);
    error.statusCode = statusCode;
    error.code = code;
    return error;
};

const assertValidTenantId = (tenantId) => {
    if (typeof tenantId !== "string") {
        throw createBillingStoreError(400, "INVALID_TENANT_CONTEXT", "Invalid tenant identity");
    }

    const trimmed = tenantId.trim();
    if (!trimmed || !TENANT_ID_PATTERN.test(trimmed)) {
        throw createBillingStoreError(400, "INVALID_TENANT_CONTEXT", "Invalid tenant identity");
    }

    return trimmed;
};

const assertValidStripeCustomerId = (stripeCustomerId) => {
    if (typeof stripeCustomerId !== "string") {
        throw createBillingStoreError(
            502,
            "BILLING_STRIPE_UNAVAILABLE",
            "Invalid Stripe customer identifier"
        );
    }

    const trimmed = stripeCustomerId.trim();
    if (!trimmed || !STRIPE_CUSTOMER_ID_PATTERN.test(trimmed)) {
        throw createBillingStoreError(
            502,
            "BILLING_STRIPE_UNAVAILABLE",
            "Invalid Stripe customer identifier"
        );
    }

    return trimmed;
};

const resolveMasterConnection = (masterConnection) => {
    const connection = masterConnection || mongoose.connection;
    billingModels.assertMasterDatabaseConnection(connection);
    return connection;
};

const resolveTenantBillingModelIfPresent = (connection) => {
    if (typeof billingModels.getTenantBillingModel === "function") {
        return billingModels.getTenantBillingModel(connection);
    }

    if (connection.models && connection.models.TenantBilling) {
        return connection.models.TenantBilling;
    }

    return null;
};

const hasUniqueTenantIdIndex = (indexes) => {
    if (!Array.isArray(indexes)) {
        return false;
    }

    return indexes.some((index) => {
        if (!index || index.unique !== true || !index.key || typeof index.key !== "object") {
            return false;
        }
        const keys = Object.keys(index.key);
        return keys.length === 1 && keys[0] === "tenantId" && index.key.tenantId === 1;
    });
};

/**
 * Verifies that the `tenant_billing` collection exposes the required unique
 * `{ tenantId: 1 }` index when an index-inspection capability exists on the
 * collection handle (and fails safely in production if index guarantees cannot
 * be verified).
 */
async function assertTenantBillingUniquenessReady(collectionHandle, options = {}) {
    const requireIndexCapability = options.requireIndexCapability === true;

    if (!collectionHandle || typeof collectionHandle.indexes !== "function") {
        if (requireIndexCapability) {
            throw createBillingStoreError(
                503,
                "BILLING_DATABASE_INDEX_REQUIRED",
                "Unable to verify unique tenantId index on tenant_billing"
            );
        }
        return;
    }

    let indexes;
    try {
        indexes = await collectionHandle.indexes();
    } catch {
        throw createBillingStoreError(
            503,
            "BILLING_DATABASE_UNAVAILABLE",
            "Unable to inspect tenant_billing indexes"
        );
    }

    if (!hasUniqueTenantIdIndex(indexes)) {
        throw createBillingStoreError(
            503,
            "BILLING_DATABASE_INDEX_REQUIRED",
            "Required unique tenantId index is missing on tenant_billing"
        );
    }
}

/**
 * Finds the billing record for a single tenant from `tenantos_master.tenant_billing`.
 *
 * @param {string} tenantId - Verified tenant identifier (`req.tenant.tenantId`).
 * @param {object} [options] - Optional masterConnection override.
 * @returns {Promise<object|null>}
 */
async function findTenantBillingByTenantId(tenantId, options = {}) {
    const safeTenantId = assertValidTenantId(tenantId);
    const connection = resolveMasterConnection(options.masterConnection);
    const TenantBillingModel = resolveTenantBillingModelIfPresent(connection);

    if (TenantBillingModel && typeof TenantBillingModel.findOne === "function") {
        const doc = await TenantBillingModel.findOne({ tenantId: safeTenantId }).lean();
        return doc || null;
    }

    if (typeof connection.collection !== "function") {
        throw createBillingStoreError(
            503,
            "DATABASE_UNAVAILABLE",
            "Master billing collection handle is unavailable"
        );
    }

    const collection = connection.collection(TENANT_BILLING_COLLECTION);
    const doc = await collection.findOne({ tenantId: safeTenantId });
    return doc || null;
}

/**
 * Persists a newly created Stripe customer ID for the tenant if one is not
 * already saved. Returns the authoritative saved record and never overwrites an
 * existing persisted `stripeCustomerId`. Handles duplicate-key races (`E11000`)
 * by re-reading the persisted record.
 *
 * @param {object} params
 * @param {string} params.tenantId - Verified tenant identifier.
 * @param {string} params.stripeCustomerId - Stripe customer ID (`cus_...`).
 * @param {object} [options]
 * @returns {Promise<object>}
 */
async function ensureTenantStripeCustomer(
    { tenantId, stripeCustomerId },
    options = {}
) {
    const safeTenantId = assertValidTenantId(tenantId);
    const safeCustomerId = assertValidStripeCustomerId(stripeCustomerId);
    const now = options.now instanceof Date ? options.now : new Date();
    const logger = options.logger || console;
    const requireIndexCapability =
        typeof options.requireIndexCapability === "boolean"
            ? options.requireIndexCapability
            : process.env.NODE_ENV === "production";

    const connection = resolveMasterConnection(options.masterConnection);
    const TenantBillingModel = resolveTenantBillingModelIfPresent(connection);

    const warnConflictIfNeeded = (persistedDoc) => {
        if (
            persistedDoc &&
            persistedDoc.stripeCustomerId &&
            persistedDoc.stripeCustomerId !== safeCustomerId &&
            typeof logger?.warn === "function"
        ) {
            logger.warn("Preserving existing persisted stripeCustomerId over conflicting value", {
                tenantId: safeTenantId
            });
        }
        return persistedDoc;
    };

    if (TenantBillingModel && typeof TenantBillingModel.findOneAndUpdate === "function") {
        await assertTenantBillingUniquenessReady(TenantBillingModel.collection, {
            requireIndexCapability
        });

        const existing = await TenantBillingModel.findOne({ tenantId: safeTenantId }).lean();
        if (existing && existing.stripeCustomerId) {
            return warnConflictIfNeeded(existing);
        }

        try {
            const updated = await TenantBillingModel.findOneAndUpdate(
                {
                    tenantId: safeTenantId,
                    $or: [
                        { stripeCustomerId: { $exists: false } },
                        { stripeCustomerId: null },
                        { stripeCustomerId: "" }
                    ]
                },
                {
                    $set: {
                        stripeCustomerId: safeCustomerId,
                        updatedAt: now
                    },
                    $setOnInsert: {
                        tenantId: safeTenantId,
                        subscriptionStatus: "none",
                        createdAt: now
                    }
                },
                {
                    upsert: true,
                    new: true,
                    runValidators: true
                }
            ).lean();

            if (updated) {
                return warnConflictIfNeeded(updated);
            }
        } catch (error) {
            if (!error || (error.code !== 11000 && error.code !== 11001)) {
                throw error;
            }
        }

        const recovered = await TenantBillingModel.findOne({ tenantId: safeTenantId }).lean();
        if (recovered && recovered.stripeCustomerId) {
            return warnConflictIfNeeded(recovered);
        }

        throw createBillingStoreError(
            503,
            "DATABASE_UNAVAILABLE",
            "Failed to persist tenant billing customer record"
        );
    }

    if (typeof connection.collection !== "function") {
        throw createBillingStoreError(
            503,
            "DATABASE_UNAVAILABLE",
            "Master billing collection handle is unavailable"
        );
    }

    const collection = connection.collection(TENANT_BILLING_COLLECTION);
    await assertTenantBillingUniquenessReady(collection, { requireIndexCapability });

    const existing = await collection.findOne({ tenantId: safeTenantId });
    if (existing && existing.stripeCustomerId) {
        return warnConflictIfNeeded(existing);
    }

    try {
        await collection.updateOne(
            {
                tenantId: safeTenantId,
                $or: [
                    { stripeCustomerId: { $exists: false } },
                    { stripeCustomerId: null },
                    { stripeCustomerId: "" }
                ]
            },
            {
                $set: {
                    stripeCustomerId: safeCustomerId,
                    updatedAt: now
                },
                $setOnInsert: {
                    tenantId: safeTenantId,
                    subscriptionStatus: "none",
                    createdAt: now
                }
            },
            { upsert: true }
        );
    } catch (error) {
        if (!error || (error.code !== 11000 && error.code !== 11001)) {
            throw error;
        }
    }

    const persisted = await collection.findOne({ tenantId: safeTenantId });
    if (persisted && persisted.stripeCustomerId) {
        return warnConflictIfNeeded(persisted);
    }

    throw createBillingStoreError(
        503,
        "DATABASE_UNAVAILABLE",
        "Failed to persist tenant billing customer record"
    );
}

module.exports = {
    TENANT_BILLING_COLLECTION,
    assertValidTenantId,
    assertValidStripeCustomerId,
    hasUniqueTenantIdIndex,
    assertTenantBillingUniquenessReady,
    findTenantBillingByTenantId,
    ensureTenantStripeCustomer
};
