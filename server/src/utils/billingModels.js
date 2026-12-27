const TenantUsageSchema = require("../models/TenantUsage");
const TenantBillingSchema = require("../models/TenantBilling");
const UsageSyncLogSchema = require("../models/UsageSyncLog");

const {
    MASTER_DATABASE_NAME
} = require("../constants/billing");

function assertMasterDatabaseConnection(connection) {
    if (!connection || connection.readyState !== 1) {
        throw new Error(
            "An active master database connection is required"
        );
    }

    if (connection.name !== MASTER_DATABASE_NAME) {
        throw new Error(
            "Billing models must use tenantos_master"
        );
    }

    return connection;
}

function getMasterModel(connection, modelName, schema) {
    const masterConnection =
        assertMasterDatabaseConnection(connection);

    return (
        masterConnection.models[modelName] ||
        masterConnection.model(modelName, schema)
    );
}

function getTenantUsageModel(connection) {
    return getMasterModel(
        connection,
        "TenantUsage",
        TenantUsageSchema
    );
}

function getTenantBillingModel(connection) {
    return getMasterModel(
        connection,
        "TenantBilling",
        TenantBillingSchema
    );
}

function getUsageSyncLogModel(connection) {
    return getMasterModel(
        connection,
        "UsageSyncLog",
        UsageSyncLogSchema
    );
}

function getBillingModels(connection) {
    return {
        TenantUsage: getTenantUsageModel(connection),
        TenantBilling: getTenantBillingModel(connection),
        UsageSyncLog: getUsageSyncLogModel(connection)
    };
}

module.exports = {
    assertMasterDatabaseConnection,
    getTenantUsageModel,
    getTenantBillingModel,
    getUsageSyncLogModel,
    getBillingModels
};