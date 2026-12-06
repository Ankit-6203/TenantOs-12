const bcrypt = require("bcrypt");

async function createTestUserStore() {

    if (process.env.NODE_ENV !== "test") {
        throw new Error(
            "Test user fixtures are only allowed in test mode"
        );
    }

    const testPassword = process.env.TEST_USER_PASSWORD;

    if (!testPassword) {
        throw new Error("TEST_USER_PASSWORD is required");
    }

    const passwordHash = await bcrypt.hash(
        testPassword,
        12
    );

    const users = [
        {
            _id: "test_acme_admin",
            tenantId: "tenant_acme",
            name: "Acme Admin",
            email: "admin@acme.com",
            passwordHash,
            role: "admin",
            status: "active"
        },
        {
            _id: "test_acme_viewer",
            tenantId: "tenant_acme",
            name: "Acme Viewer",
            email: "viewer@acme.com",
            passwordHash,
            role: "viewer",
            status: "active"
        },
        {
            _id: "test_globex_admin",
            tenantId: "tenant_globex",
            name: "Globex Admin",
            email: "admin@globex.com",
            passwordHash,
            role: "admin",
            status: "active"
        },
        {
            _id: "test_globex_viewer",
            tenantId: "tenant_globex",
            name: "Globex Viewer",
            email: "viewer@globex.com",
            passwordHash,
            role: "viewer",
            status: "active"
        }
    ];

    return {
        findUser: async (tenantId, email) => {

            if (!tenantId || !email) {
                return null;
            }

            return users.find(
                user =>
                    user.tenantId === tenantId &&
                    user.email === email.trim().toLowerCase()
            ) || null;
        }
    };
}

module.exports = createTestUserStore;