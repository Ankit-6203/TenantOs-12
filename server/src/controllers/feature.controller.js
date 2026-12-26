const {
    FEATURE_CATALOGUE,
    isValidFeatureKey,
    getFeatureMetadata
} = require("../constants/features");

const {
    getFeatureFlagModel,
    getAuditLogModel
} = require("../utils/tenantModels");

const sendError = (error, next) => {
    next(error);
};

const withTenantTransaction = async (req, callback) => {
    const connection = req.tenantConnection;

    if (
        !connection ||
        connection.readyState !== 1 ||
        typeof connection.startSession !== "function"
    ) {
        const error = new Error(
            "Tenant database transaction is unavailable"
        );
        error.statusCode = 503;
        error.code = "TENANT_TRANSACTION_UNAVAILABLE";
        throw error;
    }

    const session = await connection.startSession();

    try {
        let result;

        await session.withTransaction(async () => {
            result = await callback(session);
        });

        return result;
    } finally {
        await session.endSession();
    }
};

const writeFeatureAuditLog = async (
    req,
    feature,
    previousEnabled,
    newEnabled,
    session
) => {
    const AuditLog = getAuditLogModel(req);

    await AuditLog.create(
        [{
            actorId: req.user.userId,
            action: newEnabled
                ? "FEATURE_FLAG_ENABLED"
                : "FEATURE_FLAG_DISABLED",
            targetType: "FeatureFlag",
            targetId: feature._id.toString(),
            details: {
                featureKey: feature.key,
                previousEnabled,
                newEnabled
            }
        }],
        { session }
    );
};

// GET /api/features
const listFeatures = async (req, res, next) => {
    try {
        const FeatureFlag = getFeatureFlagModel(req);

        // Insert missing catalogue defaults without overwriting
        // any existing tenant-specific feature configuration.
        await FeatureFlag.bulkWrite(
            FEATURE_CATALOGUE.map((feature) => ({
                updateOne: {
                    filter: { key: feature.key },
                    update: {
                        $setOnInsert: {
                            key: feature.key,
                            name: feature.name,
                            description: feature.description,
                            enabled: feature.defaultEnabled
                        }
                    },
                    upsert: true
                }
            })),
            { ordered: true }
        );

        const features = await FeatureFlag.find({})
            .select("key name description enabled updatedBy createdAt updatedAt")
            .sort({ key: 1 })
            .lean();

        return res.status(200).json({
            success: true,
            data: { features }
        });
    } catch (error) {
        sendError(error, next);
    }
};

// PATCH /api/features/:key
const updateFeature = async (req, res, next) => {
    try {
        const { key } = req.params;

        if (!isValidFeatureKey(key)) {
            return res.status(400).json({
                success: false,
                code: "INVALID_FEATURE_KEY",
                message: "Unknown feature key"
            });
        }

        const body = req.body === undefined ? {} : req.body;

        if (
            !body ||
            typeof body !== "object" ||
            Array.isArray(body)
        ) {
            return res.status(400).json({
                success: false,
                code: "INVALID_FEATURE_BODY",
                message: "Request body must be an object"
            });
        }

        if (
            Object.keys(body).length !== 1 ||
            !Object.prototype.hasOwnProperty.call(body, "enabled")
        ) {
            return res.status(400).json({
                success: false,
                code: "INVALID_FEATURE_FIELDS",
                message: "Only the enabled field is supported"
            });
        }

        if (typeof body.enabled !== "boolean") {
            return res.status(400).json({
                success: false,
                code: "INVALID_FEATURE_VALUE",
                message: "Feature enabled value must be a boolean"
            });
        }

        const metadata = getFeatureMetadata(key);
        const FeatureFlag = getFeatureFlagModel(req);

        const result = await withTenantTransaction(
            req,
            async (session) => {
                let feature = await FeatureFlag.findOne({ key })
                    .session(session);

                // Initialize a missing feature using its catalogue default.
                if (!feature) {
                    const [created] = await FeatureFlag.create(
                        [{
                            key: metadata.key,
                            name: metadata.name,
                            description: metadata.description,
                            enabled: metadata.defaultEnabled
                        }],
                        { session }
                    );

                    feature = created;
                }

                const previousEnabled = feature.enabled;

                if (previousEnabled !== body.enabled) {
                    feature.enabled = body.enabled;
                    feature.updatedBy = req.user.userId;

                    await feature.save({ session });

                    await writeFeatureAuditLog(
                        req,
                        feature,
                        previousEnabled,
                        body.enabled,
                        session
                    );
                }

                return { feature };
            }
        );

        return res.status(200).json({
            success: true,
            message: "Feature flag updated successfully",
            data: { feature: result.feature }
        });
    } catch (error) {
        sendError(error, next);
    }
};

module.exports = {
    listFeatures,
    updateFeature
};
