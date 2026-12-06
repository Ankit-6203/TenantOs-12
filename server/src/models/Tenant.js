const mongoose = require("mongoose");

const tenantSchema = new mongoose.Schema(
    {
        tenantId: {
            type: String,
            required: true,
            unique: true,
            trim: true
        },

        companyName: {
            type: String,
            required: true,
            trim: true
        },

        subdomain: {
            type: String,
            required: true,
            unique: true,
            lowercase: true,
            trim: true,
            match: /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
            maxlength: 63
        },

        databaseName: {
            type: String,
            required: true,
            unique: true,
            trim: true,
            match: /^tenantos_[a-z0-9_]+$/
        },

        status: {
            type: String,
            enum: ["active", "inactive"],
            default: "active",
            required: true
        },

        branding: {
            logo: {
                type: String,
                default: null
            },

            primaryColor: {
                type: String,
                default: "#2563EB",
                match: /^#[0-9A-Fa-f]{6}$/
            },

            secondaryColor: {
                type: String,
                default: "#F8FAFC",
                match: /^#[0-9A-Fa-f]{6}$/
            }
        }
    },

    {
        timestamps: true,
        collection: "tenants"
    }
);

module.exports = mongoose.model("Tenant", tenantSchema);