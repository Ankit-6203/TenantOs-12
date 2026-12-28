const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");

const tenantModels = require("../../../utils/tenantModels");

const ACTOR_ID = new mongoose.Types.ObjectId();
const FEATURE_ID = new mongoose.Types.ObjectId();

const state = {};

const makeResponse = () => ({
    statusCode: 200,
    body: null,
    status(code) {
        this.statusCode = code;
        return this;
    },
    json(body) {
        this.body = body;
        return this;
    }
});

const makeFeature = (overrides = {}) => ({
    _id: FEATURE_ID,
    key: "custom_roles",
    name: "Custom Roles",
    description: "Allow custom role management",
    enabled: true,
    updatedBy: null,
    save: async function (options) {
        state.saveOptions = options;
        state.feature = this;
        return this;
    },
    ...overrides
});

const makeQuery = (value) => ({
    session(session) {
        state.findSession = session;
        return this;
    },
    select() {
        return this;
    },
    sort() {
        return this;
    },
    lean() {
        return Promise.resolve(value);
    },
    then(resolve, reject) {
        return Promise.resolve(value).then(resolve, reject);
    }
});

tenantModels.getFeatureFlagModel = () => ({
    bulkWrite: async (operations, options) => {
        state.bulkOperations = operations;
        state.bulkOptions = options;
        return { acknowledged: true };
    },
    find: () => makeQuery(state.features),
    findOne: (filter) => {
        state.findFilter = filter;
        return makeQuery(state.feature);
    },
    create: async (documents, options) => {
        state.createOptions = options;
        const feature = makeFeature(documents[0]);
        state.feature = feature;
        return [feature];
    }
});

tenantModels.getAuditLogModel = () => ({
    create: async (documents, options) => {
        state.auditOptions = options;

        if (state.auditFailure) {
            throw new Error("Simulated audit storage failure");
        }

        state.auditEntries.push(...documents);
        return documents;
    }
});

const controller = require("../../../controllers/feature.controller");

const req = (overrides = {}) => ({
    user: { userId: ACTOR_ID.toString() },
    params: { key: "custom_roles" },
    body: {},
    tenantConnection: {
        readyState: 1,
        startSession: async () => ({
            withTransaction: async (callback) => {
                const featureSnapshot = state.feature
                    ? { ...state.feature }
                    : null;
                const auditSnapshot = [...state.auditEntries];

                state.transactionStarted++;

                try {
                    await callback();
                    state.transactionCommitted++;
                } catch (error) {
                    state.feature = featureSnapshot;
                    state.auditEntries = auditSnapshot;
                    throw error;
                }
            },
            endSession: async () => {
                state.sessionEnded++;
            }
        })
    },
    ...overrides
});

beforeEach(() => {
    state.features = [
        makeFeature()
    ];
    state.feature = makeFeature();
    state.auditEntries = [];
    state.auditFailure = false;
    state.bulkOperations = null;
    state.bulkOptions = null;
    state.findFilter = null;
    state.findSession = null;
    state.saveOptions = null;
    state.auditOptions = null;
    state.createOptions = null;
    state.transactionStarted = 0;
    state.transactionCommitted = 0;
    state.sessionEnded = 0;
});

test("lists features and initializes missing catalogue defaults", async () => {
    const res = makeResponse();

    await controller.listFeatures(req(), res, assert.fail);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.equal(res.body.data.features.length, 1);
    assert.equal(state.bulkOperations.length, 5);

    for (const operation of state.bulkOperations) {
        assert.ok(operation.updateOne.upsert);
        assert.ok(operation.updateOne.update.$setOnInsert);
    }
});

test("updates a feature and writes an audit record in the same transaction", async () => {
    const res = makeResponse();

    await controller.updateFeature(
        req({ body: { enabled: false } }),
        res,
        assert.fail
    );

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.success, true);
    assert.equal(state.feature.enabled, false);
    assert.equal(state.feature.updatedBy.toString(), ACTOR_ID.toString());
    assert.equal(state.auditEntries.length, 1);
    assert.equal(state.auditEntries[0].action, "FEATURE_FLAG_DISABLED");
    assert.equal(state.auditEntries[0].targetType, "FeatureFlag");
    assert.equal(state.auditEntries[0].details.featureKey, "custom_roles");
    assert.equal(state.auditEntries[0].details.previousEnabled, true);
    assert.equal(state.auditEntries[0].details.newEnabled, false);
    assert.equal(state.transactionCommitted, 1);
    assert.equal(state.sessionEnded, 1);
});

test("does not create a duplicate audit record when the value is unchanged", async () => {
    const res = makeResponse();

    await controller.updateFeature(
        req({ body: { enabled: true } }),
        res,
        assert.fail
    );

    assert.equal(res.statusCode, 200);
    assert.equal(state.auditEntries.length, 0);
    assert.equal(state.saveOptions, null);
    assert.equal(state.transactionCommitted, 1);
});

test("rejects an unknown feature key", async () => {
    const res = makeResponse();

    await controller.updateFeature(
        req({
            params: { key: "unknown_feature" },
            body: { enabled: true }
        }),
        res,
        assert.fail
    );

    assert.equal(res.statusCode, 400);
    assert.equal(res.body.code, "INVALID_FEATURE_KEY");
    assert.equal(state.transactionStarted, 0);
});

test("rejects unsupported fields in feature update body", async () => {
    const res = makeResponse();

    await controller.updateFeature(
        req({
            body: { enabled: false, name: "Modified name" }
        }),
        res,
        assert.fail
    );

    assert.equal(res.statusCode, 400);
    assert.equal(res.body.code, "INVALID_FEATURE_FIELDS");
    assert.equal(state.transactionStarted, 0);
});

test("rejects non-boolean feature values", async () => {
    const res = makeResponse();

    await controller.updateFeature(
        req({ body: { enabled: "false" } }),
        res,
        assert.fail
    );

    assert.equal(res.statusCode, 400);
    assert.equal(res.body.code, "INVALID_FEATURE_VALUE");
    assert.equal(state.transactionStarted, 0);
});

test("rolls back feature update when audit creation fails", async () => {
    state.auditFailure = true;

    const res = makeResponse();
    let receivedError;

    await controller.updateFeature(
        req({ body: { enabled: false } }),
        res,
        (error) => {
            receivedError = error;
        }
    );

    assert.ok(receivedError);
    assert.match(receivedError.message, /Simulated audit storage failure/);
    assert.equal(state.feature.enabled, true);
    assert.equal(state.auditEntries.length, 0);
    assert.equal(state.transactionCommitted, 0);
    assert.equal(state.sessionEnded, 1);
});

test("returns transaction unavailable when tenant session cannot start", async () => {
    const res = makeResponse();
    let receivedError;

    await controller.updateFeature(
        req({
            body: { enabled: false },
            tenantConnection: {
                readyState: 1
            }
        }),
        res,
        (error) => {
            receivedError = error;
        }
    );

    assert.ok(receivedError);
    assert.equal(receivedError.statusCode, 503);
    assert.equal(
        receivedError.code,
        "TENANT_TRANSACTION_UNAVAILABLE"
    );
});

test("initializes a missing feature using catalogue metadata before updating", async () => {
    state.feature = null;

    const res = makeResponse();

    await controller.updateFeature(
        req({ body: { enabled: false } }),
        res,
        assert.fail
    );

    assert.equal(res.statusCode, 200);
    assert.equal(state.createOptions.session !== undefined, true);
    assert.equal(state.feature.key, "custom_roles");
    assert.equal(state.feature.enabled, false);
    assert.equal(state.auditEntries.length, 1);
    assert.equal(state.auditEntries[0].details.previousEnabled, true);
});
