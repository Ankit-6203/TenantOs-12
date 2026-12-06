
# Week 1 - Authentication Test Fixture

## Purpose

Provide temporary tenant-specific users for
authentication testing without implementing
full tenant database provisioning.

## Available Files

- server/src/fixtures/testUsers.js
- server/src/scripts/testUserFixtures.js

## Available Test Users

| Tenant ID | Email | Role |
|---|---|---|
| tenant_acme | admin@acme.com | admin |
| tenant_acme | viewer@acme.com | viewer |
| tenant_globex | admin@globex.com | admin |
| tenant_globex | viewer@globex.com | viewer |

## User Lookup Interface

store.findUser(tenantId, email)

The tenantId must come from validated backend
tenant middleware, not directly from the client.

## Environment Configuration

NODE_ENV=test
TEST_USER_PASSWORD=<temporary-test-password>

## Security Rules

- Passwords are hashed using bcrypt.
- Test users are separated by tenant ID.
- Fixtures are restricted to test mode.
- No test users are stored in MongoDB.
- Never commit actual passwords.
- Do not enable fixtures in production.

## Testing

node src/scripts/testUserFixtures.js

## Limitations

This is a temporary Week 1 testing setup.
Actual tenant database connections and persistent
User models will be implemented in Week 2.

Fixture tests do not prove complete database
or API-level tenant isolation.
