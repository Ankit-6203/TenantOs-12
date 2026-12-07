
# TenantOS - Proposed User Schema

## Purpose

Define a common user schema for authentication
and tenant-specific user management.

## Proposed User Fields

| Field | Type | Requirements |
|---|---|---|
| _id | ObjectId | Auto-generated |
| name | String | Required |
| email | String | Required, normalized, unique per tenant |
| passwordHash | String | Required, excluded from normal queries |
| role | String | admin, manager, viewer |
| status | String | active, inactive |
| createdAt | Date | Automatic |
| updatedAt | Date | Automatic |

## Default Values

- role: viewer
- status: active

## Password Security

- Passwords must never be stored in plain text.
- Use bcrypt for password hashing.
- Proposed bcrypt salt rounds: 12.
- Password hashes must not appear in API responses.

## Tenant Isolation

Each tenant will have its own database.

Planned databases:

- tenantos_acme
- tenantos_globex

Each tenant database will maintain its own
users collection.

Email uniqueness must be enforced within
the corresponding tenant database.

## Week 1 Authentication Testing

Controlled tenant-specific test fixtures may
be used for authentication integration.

The fixtures must only be available in test mode.

Full tenant-specific persistent user storage
is planned for Week 2.

## JWT Requirements

Proposed claims:

- sub (user ID)
- tenantId
- role
- iat
- exp
- iss

The tenant identity in the token must match
the resolved tenant for protected requests.

## Coordination

Database Developer: Member 2
Authentication Developer: Member 4

## Status

Proposed schema.

Final schema, role naming and authentication
contract require agreement between Member 2
and Member 4.
