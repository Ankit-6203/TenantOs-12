# Document 1: Project Overview & Problem Statement

**Project Name:** TenantOS – Multi-Tenant B2B SaaS Architecture  
**Domain:** Enterprise SaaS & Identity Management  
**Project Type:** Full-Stack Web Application  
**Technology Stack:** React.js, Node.js, Express.js, MongoDB, Mongoose, Stripe  
**Project Duration:** 4 Weeks  
**Team Size:** 4 Members

---

## 1. Project Overview

TenantOS is a multi-tenant B2B SaaS (Business-to-Business Software as a Service) platform designed to provide multiple businesses with access to a shared software application while maintaining strict separation of their data, users, permissions and branding.

In traditional software applications, different companies may require separate installations to manage their operations. This approach increases development costs, maintenance efforts and infrastructure complexity.

TenantOS addresses this challenge by providing a shared application infrastructure where multiple organizations can use the same platform through their own tenant-specific workspaces.

Each organization is identified through a unique subdomain, such as:

- `company-a.tenantos.com`
- `company-b.tenantos.com`
- `company-c.tenantos.com`

When a user accesses a company's subdomain, the backend identifies the tenant, resolves its configuration and establishes the appropriate tenant context.

The platform also provides advanced Role-Based Access Control (RBAC), allowing organizations to manage user roles and permissions dynamically. Additionally, the frontend supports white-labeling, enabling each organization to customize its workspace with its own branding, including logos and colors.

TenantOS aims to provide the foundational architecture required to build secure, scalable and customizable enterprise SaaS applications.

## 2. Project Purpose

The primary purpose of TenantOS is to develop a reusable multi-tenant infrastructure that allows multiple organizations to operate independently within a single SaaS platform.

The project focuses on solving four major challenges:

1. **Tenant Identification:** Identifying which organization is accessing the platform through its unique subdomain or authenticated tenant context.
2. **Data Isolation:** Ensuring that one organization's data cannot be accessed by another organization.
3. **Dynamic Authorization:** Managing roles and granular permissions for users across different tenant workspaces.
4. **Custom Branding:** Allowing organizations to personalize their workspace without requiring separate frontend applications.

The platform also aims to support usage tracking and metered billing through Stripe as part of its planned development.

## 3. Problem Statement

Building a B2B SaaS application that serves multiple organizations introduces significant challenges related to data security, access control and application management.

Suppose Company A and Company B both use the same SaaS application. Although they share the platform, their business data must remain completely separate.

For example:

- Company A should only be able to access its own employees, projects and business information.
- Company B should only be able to access its own employees, projects and business information.
- A user from Company A must never be able to view or modify Company B's data.

A common multi-tenancy implementation stores all organizations' records in shared database collections and adds a `companyId` or `tenantId` field to each document.

However, this approach creates a security risk. If a developer forgets to include the tenant filter in even one database query, users may accidentally gain access to another organization's information.

Other challenges include:

- **Tenant Identification:** The application needs to identify the correct organization whenever a user accesses the platform.
- **Database Isolation:** Each tenant's data must be protected against unauthorized cross-tenant access.
- **Complex Role Management:** Different users may have different roles and permissions within different organizations.
- **Dynamic Permissions:** Organizations may need custom permissions, such as allowing a user to edit billing information without granting complete administrative access.
- **Independent Branding:** Different organizations may want their own logos, colors and workspace appearance.
- **Usage-Based Billing:** SaaS platforms may need to monitor API usage for individual organizations and calculate billing based on consumption.

Therefore, there is a need for a centralized multi-tenant architecture that provides strict tenant separation, flexible authorization, dynamic tenant routing and customizable user interfaces.

## 4. Proposed Solution

TenantOS proposes a structured multi-tenant architecture in which every organization is treated as an independent tenant within a shared SaaS platform.

The application will use tenant identification, database isolation, dynamic authorization and frontend customization to address the identified problems.

### 4.1 Dynamic Tenant Routing

The backend will use Express.js middleware to identify the tenant from the incoming request's subdomain or authenticated tenant information.

For example:

`company-a.tenantos.com`

The middleware will extract the tenant identifier `company-a` and resolve the corresponding tenant configuration using a central Master Database.

The resolved tenant context will be made available throughout the request lifecycle.

### 4.2 Database Isolation

TenantOS will implement a tenant data isolation strategy using either:

- **Database-per-Tenant:** Each organization has its own separate MongoDB database.
- **Tenant-ID Sharding / Shared Collection Strategy:** Tenant records are separated using tenant identifiers and an appropriate isolation mechanism.

The final strategy will be selected during architecture design.

The objective is to prevent unauthorized access to another tenant's data and reduce the risk of accidental data leakage.

### 4.3 Advanced Role-Based Access Control (RBAC)

The platform will provide a flexible authorization engine that evaluates permissions before allowing users to perform specific actions.

It will support predefined roles such as:

- **Admin:** Manages tenant users, roles and permissions.
- **Manager:** Performs permitted management operations.
- **Viewer:** Accesses information with read-only permissions.

The system will also support granular permissions based on:

**Subject → Action → Resource**

For example:

- User → Edit → Billing
- User → View → Reports
- User → Delete → Project

Tenant administrators will be able to manage roles and assign specific permissions through the React dashboard.

### 4.4 White-Labeling UI

TenantOS will provide a customizable frontend using React.js and Styled Components.

The frontend will retrieve tenant-specific branding configurations from the backend and apply them throughout the application using React Context.

Customization will include:

- Organization logo
- Primary brand color
- Secondary brand color
- Tenant-specific workspace appearance

This will allow multiple organizations to use the same React codebase while maintaining their own visual identity.

### 4.5 Metered Billing

The platform will integrate Stripe to support usage-based billing.

It will track API usage for individual tenants and use scheduled background jobs (Cron Jobs) to synchronize usage information for billing purposes.

---

## 5. Project Objectives

The main objectives of TenantOS are:

1. Develop a centralized multi-tenant B2B SaaS infrastructure.
2. Implement dynamic tenant identification using wildcard subdomains.
3. Create a Master Database to maintain tenant information and configuration references.
4. Implement a secure tenant data isolation strategy using MongoDB.
5. Prevent unauthorized cross-tenant data access.
6. Develop a dynamic RBAC engine supporting predefined and customizable roles.
7. Implement granular permission checks for protected backend operations.
8. Build a React frontend that identifies tenants based on their hostnames.
9. Support tenant-specific branding through dynamic theming.
10. Integrate Stripe for metered billing and tenant-specific API usage tracking.
11. Develop a reusable architecture that can support multiple organizations on a common platform.

## 6. Project Scope

### 6.1 In-Scope Features

The following features are planned as part of TenantOS:

| Module | Features |
|---|---|
| Tenant Management | Tenant registration/configuration records and subdomain mapping |
| Dynamic Tenant Routing | Wildcard subdomain handling and tenant resolution middleware |
| Master Database | Central storage of tenant information |
| Database Isolation | Database-per-tenant or tenant-ID-based isolation strategy |
| RBAC | Admin, Manager, Viewer and custom roles |
| Permission Engine | Granular subject-action-resource authorization |
| Tenant Dashboard | Tenant-specific user and role management |
| White-Labeling | Dynamic logos, colors and branding |
| Frontend Routing | Hostname-based tenant identification |
| Metered Billing | Stripe integration and API usage tracking |
| Background Jobs | Scheduled usage synchronization |

### 6.2 Out-of-Scope Features

The following features are not part of the currently defined project requirements:

- Development of a complete Slack-like messaging platform.
- Development of a complete Jira-like project management system.
- Advanced analytics and business intelligence.
- Native Android or iOS applications.
- Complex enterprise integrations beyond the defined technology scope.
- Full production certification or formal SOC 2/GDPR compliance certification.

**Note:** The architecture may provide security-oriented capabilities relevant to enterprise requirements, but implementing these features does not automatically certify the platform as SOC 2 or GDPR compliant.

## 7. Target Users

TenantOS is designed for organizations and individuals who need to manage multiple business workspaces through a common SaaS platform.

### 7.1 SaaS Platform Administrator

Responsible for managing the overall platform infrastructure and tenant configurations.

Responsibilities:
- Monitor registered tenants.
- Maintain tenant configuration records.
- Manage platform-level settings.
- Monitor platform operations.

### 7.2 Tenant Administrator

The administrator of an individual organization.

Responsibilities:
- Manage the organization's workspace.
- Invite users.
- Assign roles.
- Configure user permissions.
- Customize organization branding.
- Manage permitted billing settings.

### 7.3 Manager

A user responsible for managing permitted operations within a tenant workspace.

Responsibilities:
- Access assigned management features.
- Manage permitted resources.
- Perform authorized operations.
- View relevant organizational information.

### 7.4 Viewer

A user with limited, read-oriented access.

Responsibilities:
- View permitted information.
- Access authorized dashboards and reports.
- Cannot perform restricted modification operations.

### 7.5 General Tenant User

An individual who accesses the platform through an organization's workspace and performs operations according to their assigned role and permissions.

---

## 8. High-Level Project Workflow

The overall working flow of TenantOS is:

1. A user opens an organization's unique subdomain.
2. The React frontend identifies the hostname and determines the tenant.
3. The frontend communicates with the backend.
4. Express.js middleware extracts the tenant identifier.
5. The backend retrieves the corresponding tenant configuration from the Master Database.
6. The backend establishes the appropriate tenant context and database connection.
7. The authorization engine evaluates the user's role and permissions for protected operations.
8. The application returns only the information and functionality authorized for that tenant and user.
9. The frontend loads the tenant's branding configuration.
10. Usage information is tracked for the planned metered billing functionality.

---

## 9. Expected Project Outcome

At the end of development, TenantOS is expected to provide:

- A working tenant identification and routing mechanism.
- A Master Database for managing tenant configurations.
- A MongoDB-based tenant data isolation implementation.
- A dynamic RBAC engine with granular permission checks.
- A React dashboard supporting tenant-specific branding.
- A role and permission management interface.
- Stripe-based metered billing functionality.
- Documentation describing the architecture, implementation and testing process.

The final outcome will be a foundational multi-tenant SaaS infrastructure that demonstrates how multiple organizations can securely and independently use a shared application platform.

## 10. Technology Stack

| Layer | Technology | Purpose |
|---|---|---|
| Frontend | React.js | User interface |
| Routing | React Router | Frontend navigation |
| Styling | Styled Components | Dynamic tenant branding |
| State Management | React Context API | Tenant configuration and theme management |
| Backend | Node.js | Server-side runtime |
| API Framework | Express.js | REST APIs and middleware |
| Database | MongoDB | Tenant and application data |
| ODM | Mongoose | Database models and connections |
| Payment | Stripe | Metered billing integration |
| Scheduled Tasks | Node.js Cron Jobs | Usage synchronization |
| Version Control | Git & GitHub | Team collaboration and source management |

## 11. Conclusion

TenantOS aims to solve important architectural challenges involved in developing multi-tenant B2B SaaS applications.

By combining dynamic tenant routing, strict data isolation, flexible RBAC, white-labeling and metered billing, the project establishes a foundation for building scalable and secure enterprise software.

The primary focus is to ensure that multiple organizations can use the same application infrastructure without compromising their data security, access permissions or individual workspace identity.

---

**Document Status:** Initial Draft  
**Document Version:** 1.0  
**Project:** TenantOS – Multi-Tenant B2B SaaS Architecture
