
const mongoose = require("mongoose");

const userSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
            trim: true,
            minlength: 2,
            maxlength: 100
        },

        email: {
            type: String,
            required: true,
            lowercase: true,
            trim: true,
            maxlength: 254,
            match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/
        },

        passwordHash: {
            type: String,
            required: true,
            select: false
        },

        role: {
    type: String,
    required: true,
    trim: true,
    default: "Viewer"
},

        status: {
            type: String,
            enum: ["active", "inactive"],
            default: "active",
            required: true
        }
    },
    {
        timestamps: true,
        collection: "users"
    }
);

// Email uniqueness is scoped to the tenant database.
userSchema.index(
    { email: 1 },
    { unique: true }
);

// Export schema so it can be registered on
// the appropriate tenant-specific connection later.
module.exports = userSchema;
