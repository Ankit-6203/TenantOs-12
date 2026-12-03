# Document 3: System Architecture & Database Design

**Project Name:** TenantOS – Multi-Tenant B2B SaaS Architecture  
**Domain:** Enterprise SaaS & Identity Management  
**Document Type:** System Architecture & Database Design  
**Document Version:** 1.0  
**Status:** Proposed Architecture  
**Project Duration:** 4 Weeks  
**Team Size:** 4 Members

---

# 1. Introduction

## 1.1 Purpose

This document describes the technical architecture and database design of TenantOS.

It defines how the frontend, backend, tenant resolution middleware, Master Database, tenant-specific databases, RBAC engine and billing services interact with each other.

It also describes the database isolation strategy, major collections, relationships between entities and the flow of data throughout the application.

## 1.2 Architecture Goals

The architecture is designed to achieve the following goals:

1. Identify tenants using unique subdomains.
2. Maintain a centralized registry of all tenants.
3. Establish separate MongoDB databases for individual tenants.
4. Prevent unauthorized cross-tenant data access.
5. Support dynamic roles and granular permissions.
6. Provide tenant-specific branding.
7. Track API usage separately for each tenant.
8. Support Stripe-based metered billing.
9. Maintain a modular and maintainable application structure.

---

# 2. High-Level System Architecture

TenantOS follows a layered client-server architecture.

The React frontend communicates with the Node.js and Express.js backend through REST APIs.

The backend identifies the tenant, retrieves its configuration from the Master Database and establishes the appropriate tenant database connection.

The RBAC engine validates user permissions before protected operations are executed.

## 2.1 Architecture Diagram

```mermaid
flowchart TB
    U[User / Browser]

    subgraph FE["Frontend Layer - React.js"]
        R[React Router]
        HD[Hostname Detection]
        TC[Tenant Context]
        UI[Dashboard / Login / Role UI]
        TH[Dynamic Theme Provider]
    end

    subgraph BE["Backend Layer - Node.js + Express.js"]
        API[REST API]
        TR[Tenant Resolution Middleware]
        TM[Tenant Context Middleware]
        AUTH[JWT Authentication]
        RBAC[RBAC Authorization Engine]
        CTRL[Controllers / Services]
        USAGE[API Usage Tracking]
    end

    subgraph DB["Database Layer - MongoDB"]
        MDB[(Master Database)]
        A[(Company A Database)]
        B[(Company B Database)]
        C[(Company C Database)]
    end

    subgraph EXT["External Services"]
        STRIPE[Stripe API]
        CRON[Cron Job]
    end

    U --> R
    R --> HD
    HD --> TC
    TC --> UI
    UI --> TH
    UI --> API

    API --> TR
    TR --> MDB
    TR --> TM
    TM --> AUTH
    AUTH --> RBAC
    RBAC --> CTRL

    CTRL --> A
    CTRL --> B
    CTRL --> C

    CTRL --> USAGE
    USAGE --> CRON
    CRON --> STRIPE
    STRIPE --> CRON

    MDB -. Tenant Mapping .-> TM
```

## 2.2 Architecture Components

### A. Frontend Layer

**Technology:** React.js, React Router, Styled Components, React Context API.

Responsibilities:

- Read the current browser hostname.
- Identify the tenant subdomain.
- Display the appropriate tenant login page.
- Communicate with backend REST APIs.
- Store tenant branding configuration in React Context.
- Apply dynamic theme settings.
- Display dashboard features according to user permissions.

### B. Backend Layer

**Technology:** Node.js and Express.js.

Responsibilities:

- Handle incoming HTTP requests.
- Extract tenant identifiers from hostnames.
- Retrieve tenant configuration.
- Establish tenant-specific database connections.
- Validate authentication tokens.
- Verify user membership.
- Enforce RBAC permissions.
- Execute business logic.
- Track API usage.

### C. Database Layer

**Technology:** MongoDB and Mongoose.

The database layer contains:

1. Master Database – stores central tenant information.
2. Tenant Database A – stores Company A's application data.
3. Tenant Database B – stores Company B's application data.
4. Tenant Database C – stores Company C's application data.

Each tenant database operates independently.

### D. External Services

**Stripe:** Handles billing-related operations and usage-based billing integration.

**Cron Jobs:** Periodically process pending usage records and synchronize eligible usage with Stripe.

---

# 3. Database Architecture Strategy

## 3.1 Selected Strategy: Database-per-Tenant

TenantOS will use the Database-per-Tenant approach.

In this approach, each organization receives its own separate MongoDB database.

Example:

| Tenant | Subdomain | Database |
|---|---|---|
| Company A | company-a.tenantos.com | tenant_company_a |
| Company B | company-b.tenantos.com | tenant_company_b |
| Company C | company-c.tenantos.com | tenant_company_c |

The Master Database maintains the mapping between each tenant and its database configuration.

### How it works

1. A user accesses a tenant subdomain.
2. Express middleware extracts the tenant identifier.
3. The backend searches the Master Database.
4. The tenant record provides the database configuration reference.
5. The backend retrieves or creates the corresponding Mongoose connection.
6. Tenant-specific operations execute through that connection.

## 3.2 Why Database-per-Tenant?

| Factor | Database-per-Tenant |
|---|---|
| Data isolation | Separate database for each tenant |
| Cross-tenant leakage risk | Reduced compared with shared collections, but still requires secure application authorization |
| Tenant customization | Easier to manage tenant-specific data |
| Backup and recovery | Tenant-level backup and restore can be managed independently |
| Database management | More connections and databases to maintain |
| Scalability | Requires connection and infrastructure management |

### Advantages

- Stronger logical separation of tenant data.
- Easier tenant-specific backup and restoration.
- Reduced dependence on developers remembering tenant filters in every query.
- Easier tenant-level data management.
- Supports tenant-specific database configuration.

### Limitations

- Database count increases as tenants increase.
- Connection pooling and caching become important.
- Database provisioning requires additional management.
- Monitoring and backup operations become more complex.

**Security note:** Separate databases do not automatically guarantee complete security. The backend must still validate tenant context, authenticate users, enforce permissions and prevent unauthorized database selection.

---

# 4. Master Database Design

## 4.1 Purpose

The Master Database is the central registry of all tenants.

It does not store the normal business data of individual tenants.

Its primary responsibility is to identify tenants and maintain their configuration references.

**Database Name:** `tenantos_master`

## 4.2 Collection: tenants

This collection stores information about registered organizations.

### Suggested Schema

| Field | Data Type | Description |
|---|---|---|
| _id | ObjectId | Unique MongoDB document ID |
| tenantId | String | Unique tenant identifier |
| companyName | String | Organization name |
| subdomain | String | Unique subdomain |
| databaseName | String | Tenant database name |
| connectionSecretRef | String | Reference to secure database credentials/configuration |
| status | String | active / inactive |
| createdAt | Date | Creation timestamp |
| updatedAt | Date | Last update timestamp |

### Example Document

```json
{
  "_id": "675a12345678901234567890",
  "tenantId": "tenant_001",
  "companyName": "Company A",
  "subdomain": "company-a",
  "databaseName": "tenant_company_a",
  "connectionSecretRef": "tenant-a-db-secret",
  "status": "active",
  "createdAt": "2026-12-01T10:00:00Z",
  "updatedAt": "2026-12-01T10:00:00Z"
}
```

This is sample data for documentation, not a real database record.

### Important Indexes

- Unique index on `tenantId`.
- Unique index on `subdomain`.
- Index on `status`.

### Security Consideration

The Master Database must not expose actual database passwords or connection credentials through tenant lookup APIs.

The `connectionSecretRef` represents a secure reference, not a password.

---

# 5. Tenant Database Design

Every tenant will have a separate database with the same initial collection structure.

Example:

- `tenant_company_a`
- `tenant_company_b`
- `tenant_company_c`

The collections inside each tenant database will store only that tenant's application data.

## 5.1 Collection: users

Stores users belonging to an individual tenant.

| Field | Data Type | Description |
|---|---|---|
| _id | ObjectId | Unique user ID |
| name | String | User's full name |
| email | String | User email |
| passwordHash | String | Hashed password |
| status | String | active / inactive |
| createdAt | Date | Account creation date |
| updatedAt | Date | Last update date |

**Indexes:**
- Unique index on normalized email, subject to the chosen account identity model.
- Index on status.

## 5.2 Collection: roles

Stores predefined and custom roles.

| Field | Data Type | Description |
|---|---|---|
| _id | ObjectId | Unique role ID |
| name | String | Role name |
| description | String | Role description |
| isSystemRole | Boolean | Identifies predefined roles |
| createdAt | Date | Creation date |
| updatedAt | Date | Last update date |

Example roles:

- Admin
- Manager
- Viewer
- Custom roles created by tenant administrators.

## 5.3 Collection: permissions

Stores granular permissions available within the tenant.

| Field | Data Type | Description |
|---|---|---|
| _id | ObjectId | Unique permission ID |
| resource | String | Resource name |
| action | String | Permitted action |
| description | String | Permission description |

Examples:

| Resource | Action | Permission |
|---|---|---|
| Project | View | project:view |
| Project | Create | project:create |
| Project | Edit | project:edit |
| Project | Delete | project:delete |
| Billing | View | billing:view |
| Billing | Edit | billing:edit |
| Users | Invite | users:invite |

## 5.4 Collection: rolePermissions

Maps roles to their assigned permissions.

| Field | Data Type | Description |
|---|---|---|
| _id | ObjectId | Unique mapping ID |
| roleId | ObjectId | Reference to roles |
| permissionId | ObjectId | Reference to permissions |
| createdAt | Date | Mapping creation date |

A role can have multiple permissions, and a permission can be assigned to multiple roles.

## 5.5 Collection: userRoles

Maps users to their assigned roles.

| Field | Data Type | Description |
|---|---|---|
| _id | ObjectId | Unique assignment ID |
| userId | ObjectId | Reference to users |
| roleId | ObjectId | Reference to roles |
| assignedAt | Date | Assignment date |
| assignedBy | ObjectId | Administrator who assigned the role |

This mapping allows multiple roles to be assigned to a user if required.

## 5.6 Collection: branding

Stores tenant-specific visual configuration.

| Field | Data Type | Description |
|---|---|---|
| _id | ObjectId | Unique branding ID |
| logoUrl | String | Organization logo URL |
| primaryColor | String | Main brand color |
| secondaryColor | String | Secondary brand color |
| backgroundColor | String | Workspace background |
| textColor | String | Default text color |
| updatedAt | Date | Last update date |

Each tenant initially has one active branding configuration.

## 5.7 Collection: usageRecords

Stores API usage information for metered billing.

| Field | Data Type | Description |
|---|---|---|
| _id | ObjectId | Usage record ID |
| eventId | String | Unique usage event ID |
| endpoint | String | API endpoint |
| method | String | HTTP method |
| quantity | Number | Usage quantity |
| recordedAt | Date | Usage timestamp |
| billingStatus | String | pending / synced / failed |
| stripeUsageReference | String | Stripe usage reference, when applicable |

Every usage record belongs to the tenant database in which it is stored.

## 5.8 Collection: billing

Stores billing-related references for the tenant.

| Field | Data Type | Description |
|---|---|---|
| _id | ObjectId | Billing record ID |
| stripeCustomerId | String | Stripe customer reference |
| subscriptionId | String | Stripe subscription reference |
| planName | String | Selected plan |
| billingStatus | String | Current billing status |
| updatedAt | Date | Last update date |

Sensitive Stripe secret keys must remain in secure server-side configuration and must never be stored in this collection.

## 5.9 Optional Collection: invitations

Stores pending user invitations.

| Field | Data Type | Description |
|---|---|---|
| _id | ObjectId | Invitation ID |
| email | String | Invited user's email |
| roleId | ObjectId | Assigned role |
| tokenHash | String | Hashed invitation token |
| expiresAt | Date | Invitation expiry |
| status | String | pending / accepted / expired |
| invitedBy | ObjectId | Inviting administrator |

---

# 6. Database Structure Overview

```text
tenantos_master
│
└── tenants
    ├── Company A
    ├── Company B
    └── Company C


tenant_company_a
│
├── users
├── roles
├── permissions
├── rolePermissions
├── userRoles
├── branding
├── usageRecords
├── billing
└── invitations


tenant_company_b
│
├── users
├── roles
├── permissions
├── rolePermissions
├── userRoles
├── branding
├── usageRecords
├── billing
└── invitations


tenant_company_c
│
├── users
├── roles
├── permissions
├── rolePermissions
├── userRoles
├── branding
├── usageRecords
├── billing
└── invitations
```

The collection structure is initially the same for every tenant, but the actual documents are stored in separate databases.

---

# 7. Entity Relationship Diagram (ER Diagram)

The following ER diagram represents the logical relationships between the entities inside an individual tenant database.

```mermaid
erDiagram
    USERS {
        ObjectId _id PK
        string name
        string email
        string passwordHash
        string status
    }

    ROLES {
        ObjectId _id PK
        string name
        string description
        boolean isSystemRole
    }

    PERMISSIONS {
        ObjectId _id PK
        string resource
        string action
        string description
    }

    USER_ROLES {
        ObjectId _id PK
        ObjectId userId FK
        ObjectId roleId FK
        ObjectId assignedBy FK
    }

    ROLE_PERMISSIONS {
        ObjectId _id PK
        ObjectId roleId FK
        ObjectId permissionId FK
    }

    BRANDING {
        ObjectId _id PK
        string logoUrl
        string primaryColor
        string secondaryColor
    }

    USAGE_RECORDS {
        ObjectId _id PK
        string eventId
        string endpoint
        number quantity
        string billingStatus
    }

    BILLING {
        ObjectId _id PK
        string stripeCustomerId
        string subscriptionId
        string billingStatus
    }

    INVITATIONS {
        ObjectId _id PK
        string email
        ObjectId roleId FK
        string status
    }

    USERS ||--o{ USER_ROLES : assigned
    ROLES ||--o{ USER_ROLES : contains
    ROLES ||--o{ ROLE_PERMISSIONS : grants
    PERMISSIONS ||--o{ ROLE_PERMISSIONS : included
    USERS ||--o{ USER_ROLES : assigns
    ROLES ||--o{ INVITATIONS : proposed_for
```

**Note:** MongoDB is a document-oriented database, so these relationships are logical references implemented using ObjectId fields rather than SQL foreign-key constraints.

The `branding`, `usageRecords` and `billing` collections are associated with their tenant through database-level separation. They do not require a tenantId field in every document when each tenant has its own database.

---

# 8. Data Flow Diagrams

## 8.1 Tenant Resolution Data Flow

This flow explains how TenantOS identifies an organization.

```mermaid
flowchart TD
    A[User Opens Tenant Subdomain]
    B[Browser Sends Request]
    C[Express Tenant Middleware]
    D[Extract Subdomain]
    E[Query Master Database]
    F{Tenant Exists?}
    G{Tenant Active?}
    H[Load Tenant Configuration]
    I[Attach Tenant Context]
    J[Continue Request]
    K[Return Tenant Not Found]
    L[Return Tenant Inactive]

    A --> B
    B --> C
    C --> D
    D --> E
    E --> F
    F -->|No| K
    F -->|Yes| G
    G -->|No| L
    G -->|Yes| H
    H --> I
    I --> J
```

## 8.2 Tenant Database Connection Flow

```mermaid
flowchart TD
    A[Resolved Tenant Context]
    B[Read Database Configuration]
    C[Check Connection Cache]
    D{Connection Exists?}
    E[Reuse Existing Connection]
    F[Create New Mongoose Connection]
    G[Validate Connection]
    H[Attach Tenant DB to Request]
    I[Execute Tenant Database Query]
    J[Return Response]
    K[Handle Connection Error]

    A --> B
    B --> C
    C --> D
    D -->|Yes| E
    D -->|No| F
    F --> G
    G -->|Success| H
    G -->|Failure| K
    E --> H
    H --> I
    I --> J
```

## 8.3 Authentication and Authorization Flow

```mermaid
flowchart TD
    A[User Sends Protected API Request]
    B[Resolve Tenant]
    C[Load Tenant Database]
    D[Validate JWT]
    E{Token Valid?}
    F[Verify Tenant Membership]
    G{Membership Valid?}
    H[Load User Roles]
    I[Evaluate Required Permission]
    J{Permission Granted?}
    K[Execute Controller]
    L[Return 401 Unauthorized]
    M[Return 403 Forbidden]
    N[Return API Response]

    A --> B
    B --> C
    C --> D
    D --> E
    E -->|No| L
    E -->|Yes| F
    F --> G
    G -->|No| M
    G -->|Yes| H
    H --> I
    I --> J
    J -->|No| M
    J -->|Yes| K
    K --> N
```

## 8.4 Metered Billing Data Flow

```mermaid
flowchart TD
    A[Tenant Makes API Request]
    B[API Usage Middleware]
    C[Identify Tenant]
    D[Record Usage in Tenant DB]
    E[Usage Status: Pending]
    F[Scheduled Cron Job]
    G[Collect Eligible Usage]
    H[Send Usage to Stripe]
    I{Synchronization Successful?}
    J[Mark Usage as Synced]
    K[Log Error and Retry Safely]

    A --> B
    B --> C
    C --> D
    D --> E
    E --> F
    F --> G
    G --> H
    H --> I
    I -->|Yes| J
    I -->|No| K
```

---

# 9. Complete Request Lifecycle

When a user accesses a protected tenant API, the backend follows this sequence:

1. The browser sends an HTTP request to the tenant subdomain.
2. Express receives the request.
3. Tenant resolution middleware extracts the subdomain.
4. The Master Database is queried to find the tenant.
5. The tenant's active status is checked.
6. The corresponding database connection is retrieved or created.
7. The tenant database connection is attached to the request context.
8. JWT authentication middleware validates the user's token.
9. The user's membership in the resolved tenant is verified.
10. RBAC middleware checks the required permission.
11. The controller performs the requested operation using the tenant database.
12. API usage is recorded where applicable.
13. The backend returns the response.

**Important:** The tenant context must be resolved and validated server-side. The backend must not trust a tenant ID supplied only by the frontend.

---

# 10. Backend Architecture and Folder Structure

Suggested backend structure:

```text
backend/
│
├── src/
│   │
│   ├── config/
│   │   ├── masterDatabase.js
│   │   └── tenantDatabase.js
│   │
│   ├── middleware/
│   │   ├── tenantResolver.js
│   │   ├── tenantConnection.js
│   │   ├── authenticate.js
│   │   ├── verifyMembership.js
│   │   └── checkPermission.js
│   │
│   ├── models/
│   │   ├── master/
│   │   │   └── Tenant.js
│   │   │
│   │   └── tenant/
│   │       ├── User.js
│   │       ├── Role.js
│   │       ├── Permission.js
│   │       ├── RolePermission.js
│   │       ├── UserRole.js
│   │       ├── Branding.js
│   │       ├── UsageRecord.js
│   │       ├── Billing.js
│   │       └── Invitation.js
│   │
│   ├── routes/
│   │   ├── tenantRoutes.js
│   │   ├── authRoutes.js
│   │   ├── userRoutes.js
│   │   ├── roleRoutes.js
│   │   ├── brandingRoutes.js
│   │   └── billingRoutes.js
│   │
│   ├── controllers/
│   ├── services/
│   ├── jobs/
│   │   └── usageSyncJob.js
│   │
│   ├── utils/
│   ├── app.js
│   └── server.js
│
├── .env.example
├── package.json
└── README.md
```

This is a proposed structure. The team can adjust it according to implementation needs.

---

# 11. Frontend Architecture and Folder Structure

Suggested frontend structure:

```text
frontend/
│
├── src/
│   │
│   ├── components/
│   │   ├── Navbar.jsx
│   │   ├── Sidebar.jsx
│   │   └── ProtectedRoute.jsx
│   │
│   ├── pages/
│   │   ├── Login.jsx
│   │   ├── Dashboard.jsx
│   │   ├── Users.jsx
│   │   ├── Roles.jsx
│   │   └── Branding.jsx
│   │
│   ├── context/
│   │   ├── TenantContext.jsx
│   │   ├── AuthContext.jsx
│   │   └── ThemeContext.jsx
│   │
│   ├── routes/
│   │   └── AppRoutes.jsx
│   │
│   ├── services/
│   │   ├── api.js
│   │   └── tenantService.js
│   │
│   ├── styles/
│   ├── utils/
│   ├── App.jsx
│   └── main.jsx
│
├── .env.example
├── package.json
└── README.md
```

---

# 12. API and Database Interaction Overview

The following APIs are proposed for the main modules.

| Method | Endpoint | Purpose |
|---|---|---|
| GET | /api/tenant/resolve | Resolve tenant from request hostname |
| GET | /api/tenant/branding | Retrieve tenant branding |
| POST | /api/auth/login | Authenticate tenant user |
| GET | /api/auth/me | Retrieve authenticated user information |
| GET | /api/users | List tenant users |
| POST | /api/users/invite | Invite a tenant user |
| GET | /api/roles | Retrieve tenant roles |
| POST | /api/roles | Create custom role |
| PUT | /api/roles/:id/permissions | Update role permissions |
| GET | /api/usage | Retrieve tenant usage |
| POST | /api/billing/checkout | Initiate billing checkout |

All tenant-specific APIs must resolve and validate the tenant context before accessing tenant data.

Stripe webhooks should use a separate verified webhook flow. They must validate Stripe signatures and identify the correct tenant using trusted billing metadata or stored Stripe references.

---

# 13. Database Security and Isolation Rules

The following rules must be enforced:

1. The Master Database is used only for tenant registry and configuration management.
2. Every tenant has a separate application database.
3. Tenant database selection must be controlled by trusted server-side tenant resolution.
4. A client must never be allowed to supply an arbitrary database name or connection string.
5. Every protected API must validate the tenant context.
6. Every authenticated user must be verified as a member of the current tenant.
7. RBAC permissions must be checked on the backend.
8. Database credentials must be stored securely.
9. Sensitive information must not appear in API responses or logs.
10. Database connection caching must be bounded and connections must be managed safely.
11. Stripe webhook events must be verified before processing.
12. Usage synchronization must be idempotent to avoid duplicate billing events.

---

# 14. Important Architecture Decisions

| Decision | Selected Approach | Reason |
|---|---|---|
| Architecture | Layered client-server architecture | Clear separation of responsibilities |
| Tenant Identification | Wildcard subdomain | Unique tenant workspace |
| Tenant Registry | Central Master Database | Centralized tenant mapping |
| Database Isolation | Database-per-Tenant | Strong logical data separation |
| Database ODM | Mongoose | MongoDB connection and schema management |
| Authentication | JWT-based authentication | Stateless API authentication |
| Authorization | Custom RBAC engine | Granular permissions |
| Frontend State | React Context API | Shared tenant and theme state |
| Styling | Styled Components | Dynamic tenant branding |
| Billing | Stripe | Usage-based billing integration |
| Background Jobs | Node.js Cron Jobs | Scheduled usage processing |

---

# 15. Assumptions and Technical Constraints

## Assumptions

- Each tenant has a unique subdomain.
- The Master Database is accessible to the backend.
- Every tenant database follows a common initial schema.
- The frontend and backend are separate applications.
- Users authenticate within a tenant workspace.
- The same React application serves multiple tenants.
- Stripe test mode is available for development.

## Technical Constraints

- Wildcard subdomains must be configured in the development or deployment environment.
- Local development must support testing multiple tenant hostnames.
- MongoDB must support the chosen connection architecture.
- Connection pooling and caching must be implemented carefully.
- Tenant-specific operations must never use an unverified database connection.
- All sensitive credentials must remain on the backend.

---

# 16. Conclusion

TenantOS uses a layered architecture with a React frontend, Node.js and Express backend, a central Master Database and separate MongoDB databases for each tenant.

The Master Database identifies organizations and maintains their configuration references. Express middleware resolves the tenant and selects the correct database connection. Authentication and RBAC ensure that users can access only the resources permitted within their tenant.

The frontend supports tenant-specific routing and white-labeling, while Stripe and scheduled jobs support metered billing.

This architecture provides a technical foundation for building a secure, maintainable and scalable multi-tenant B2B SaaS platform.

---

**Document Owner:** TenantOS Development Team  
**Document Version:** 1.0  
**Status:** Proposed Architecture  
**Next Document:** Document 4 – API Specification & Authentication Design
