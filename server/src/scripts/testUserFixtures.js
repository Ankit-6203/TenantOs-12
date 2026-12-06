const assert = require("node:assert/strict");

process.env.NODE_ENV = "test";

const createTestUserStore =
    require("../fixtures/testUsers");

async function runTests() {

    const store = await createTestUserStore();

    const acmeUser = await store.findUser(
        "tenant_acme",
        "admin@acme.com"
    );

    assert.equal(acmeUser.role, "admin");

    console.log("PASS: Acme user found");

    const globexUser = await store.findUser(
        "tenant_globex",
        "admin@globex.com"
    );

    assert.equal(globexUser.role, "admin");

    console.log("PASS: Globex user found");

    const crossTenant = await store.findUser(
        "tenant_globex",
        "admin@acme.com"
    );

    assert.equal(crossTenant, null);

    console.log("PASS: Cross-tenant user rejected");

    const unknown = await store.findUser(
        "tenant_unknown",
        "admin@acme.com"
    );

    assert.equal(unknown, null);

    console.log("PASS: Unknown tenant rejected");

    console.log("\nAll 4 fixture tests passed!");
}

runTests().catch(error => {
    console.error("Test failed:", error.message);
    process.exitCode = 1;
});