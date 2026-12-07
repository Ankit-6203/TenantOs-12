
const env = require("../config/env");

const errorHandler = (err, req, res, next) => {
    console.error(err);

    const statusCode = err.statusCode || 500;

    const response = {
        success: false,
        code: err.code || "INTERNAL_SERVER_ERROR",
        message:
            statusCode === 500 && env.NODE_ENV === "production"
                ? "Internal server error"
                : err.message || "Something went wrong"
    };

    if (env.NODE_ENV === "development" && err.stack) {
        response.stack = err.stack;
    }

    res.status(statusCode).json(response);
};

module.exports = errorHandler;
