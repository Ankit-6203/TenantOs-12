const mongoose = require("mongoose");
const TenantUsageSchema = require("../../models/TenantUsage");

function installMasterUsageMock(records = []) {
    const connection = mongoose.connection;

    const originalReadyState = Object.getOwnPropertyDescriptor(
        connection,
        "readyState"
    );
    const originalName = Object.getOwnPropertyDescriptor(
        connection,
        "name"
    );

    const existingModel = connection.models.TenantUsage;
    const originalFindOneAndUpdate = existingModel
        ? Object.getOwnPropertyDescriptor(existingModel, "findOneAndUpdate")
        : null;

    Object.defineProperty(connection, "readyState", {
        value: 1,
        configurable: true
    });
    Object.defineProperty(connection, "name", {
        value: "tenantos_master",
        configurable: true
    });

    const TenantUsage =
        existingModel || connection.model("TenantUsage", TenantUsageSchema);

    TenantUsage.findOneAndUpdate = async (filter, update, options = {}) => {
        const index = records.findIndex((record) =>
            record.tenantId === filter.tenantId &&
            record.metric === filter.metric &&
            record.periodStart.getTime() === filter.periodStart.getTime() &&
            record.periodEnd.getTime() === filter.periodEnd.getTime() &&
            record.syncStatus === filter.syncStatus
        );

        if (index !== -1) {
            records[index] = {
                ...records[index],
                quantity: records[index].quantity + (update.$inc?.quantity || 0),
                updatedAt: new Date()
            };

            return { ...records[index] };
        }

        if (!options.upsert) return null;

        const now = new Date();
        const created = {
            _id: new mongoose.Types.ObjectId(),
            tenantId: filter.tenantId,
            metric: filter.metric,
            periodStart: filter.periodStart,
            periodEnd: filter.periodEnd,
            syncStatus: "pending",
            syncedAt: null,
            quantity: update.$inc?.quantity || 0,
            createdAt: now,
            updatedAt: now
        };

        records.push(created);
        return { ...created };
    };

    let restored = false;

    return {
        records,
        restore() {
            if (restored) return;
            restored = true;

            if (existingModel) {
                if (originalFindOneAndUpdate) {
                    Object.defineProperty(
                        TenantUsage,
                        "findOneAndUpdate",
                        originalFindOneAndUpdate
                    );
                } else {
                    delete TenantUsage.findOneAndUpdate;
                }
            } else {
                connection.deleteModel("TenantUsage");
            }

            if (originalReadyState) {
                Object.defineProperty(connection, "readyState", originalReadyState);
            } else {
                delete connection.readyState;
            }

            if (originalName) {
                Object.defineProperty(connection, "name", originalName);
            } else {
                delete connection.name;
            }
        }
    };
}

module.exports = { installMasterUsageMock };
