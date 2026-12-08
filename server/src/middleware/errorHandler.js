const errorHandler = (err, req, res, next) => {
    console.error(err);

    if (res.headersSent) {
        return next(err);
    }

    const statusCode = err.statusCode || 500;

    const errorMessages = {
        INVALID_HOSTNAME: "Invalid tenant hostname",
        NO_TENANT_SUBDOMAIN: "Invalid tenant hostname",
        TENANT_NOT_FOUND: "Tenant not found",
        TENANT_INACTIVE: "This organization is currently unavailable"
    };

    const message =
        statusCode >= 500
            ? "Internal server error"
            : errorMessages[err.code] || "Something went wrong";

    return res.status(statusCode).json({
        success: false,
        message
    });
};

module.exports = errorHandler;
