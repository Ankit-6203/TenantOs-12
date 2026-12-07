
# TenantOS - Database Setup

## Developer
- Name: Shyam Jadav
- Role: Member 2 - Database Developer
- Phase: Week 1

## Technology Stack

- MongoDB Atlas
- Mongoose
- Node.js
- Express.js
- dotenv

## Database Configuration

- Cluster: TenantOS-Dev
- Master Database: tenantos_master
- Collection: tenants
- Architecture: Database-per-Tenant (planned)

## Local Backend Setup

1. Clone the shared project repository.
2. Navigate to the server directory.
3. Run npm install.
4. Create a .env file using .env.example.
5. Configure MASTER_DATABASE_URI.
6. Start the backend using npm run dev.

## Environment Variable

MASTER_DATABASE_URI=mongodb+srv://USERNAME:PASSWORD@CLUSTER_HOST/tenantos_master?authSource=admin

Use your dedicated database credentials.

## Seeded Tenants

| Tenant | Subdomain | Database Name | Status |
|---|---|---|---|
| Acme Corporation | acme | tenantos_acme | active |
| Globex Corporation | globex | tenantos_globex | active |

## Network Access

The developer's public IP address must be
allowlisted in MongoDB Atlas.

## Security

- Never commit actual .env files.
- Never expose database credentials.
- Use dedicated database users.
- Apply minimum required database permissions.
- Keep database connections on the backend.
- Rotate exposed credentials immediately.

## Database Verification

Run from the server directory:

node src/scripts/testTenants.js

## Week 1 Scope

The master database and tenant registry are
implemented.

Separate tenant database provisioning and
connection pooling are planned for Week 2.
