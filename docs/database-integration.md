
# TenantOS - Database Integration Guide

## Purpose

This document explains how the database module
integrates with backend, frontend and authentication
components.

## Database Module

Branch: feature/database-setup

Main components:

- server/src/config/database.js
- server/src/models/Tenant.js
- server/src/scripts/
- server/src/fixtures/testUsers.js

## Backend Integration

1. Establish the master database connection.
2. Extract tenant information from the request.
3. Query the Tenant model using the subdomain.
4. Verify that the tenant exists.
5. Verify that the tenant status is active.
6. Attach trusted tenant information to the request.
7. Continue to the appropriate controller.

## Tenant Lookup Example

Tenant.findOne({
  subdomain: "acme",
  status: "active"
});

## Frontend Integration

The frontend communicates with the backend
tenant resolution API.

The frontend must not directly connect to MongoDB.

Public tenant information may include:

- Company name
- Subdomain
- Branding configuration

Database credentials and internal database names
must not be exposed to the frontend.

## Authentication Integration

Week 1 authentication testing uses controlled
tenant-specific user fixtures where required.

User lookup must include the resolved tenant ID
and normalized email address.

Full tenant-specific database connections are
planned for Week 2.

## Error Handling

The backend must handle:

- Unknown tenants
- Inactive tenants
- Database connection failures
- Invalid tenant identifiers
- Invalid credentials

## Integration Status

- Master database: Completed
- Tenant model: Completed
- Seed data: Completed
- Database validation: Completed
- Authentication fixtures: Prepared
- Backend API integration: Pending verification
- Frontend integration: Pending verification
- Authentication integration: Pending verification
