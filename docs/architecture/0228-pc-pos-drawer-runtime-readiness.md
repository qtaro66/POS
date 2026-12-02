# Drawer audit runtime privileges and readiness

Continues 0227. Previous native acceptance used an owner connection for Central
persistence. Add eight cases using a separate synthetic restricted Central role,
bringing the preserved native plan to 34 cases: 21 real HTTPS/mTLS and 13 non-TLS
cases, all with actual PostgreSQL. No role is provisioned outside the disposable
cluster and no production database credentials or deployment policy are changed.

## Production readiness correction

Schema readiness previously inspected structure and migration versions without
checking whether the effective runtime identity could perform audit ingestion.
An intact schema could therefore look ready after SELECT or INSERT was revoked.
The probe now also requires public schema USAGE and effective SELECT and INSERT
on branch_id, audit_id, content_json and content_sha256. Missing required rights
returns not ready; the existing HTTP boundary returns unavailable and retains the
Branch publication without acknowledging an uncommitted audit.

Table-level grants and grants on just the required columns are both supported.
Metadata inspection uses pg_catalog.pg_attribute and pg_type for type/not-null
checks, separately from privilege checks. Privilege-filtered information_schema
metadata could otherwise hide received_at even though the runtime inserts its
default and does not need direct SELECT/INSERT rights on that column. Dropped and
system columns cannot satisfy the structural check.

The checks use PostgreSQL's effective privilege inquiry functions; see the
[PostgreSQL 17 reference](https://www.postgresql.org/docs/17/functions-info.html#FUNCTIONS-INFO-ACCESS-TABLE).
The probe checks access rather than granting it. Migration versions, endpoint
contracts, error status conventions and feature defaults are unchanged.

## Restricted fixture and acceptance

Each case migrates its owned temporary database using the fixture owner, then
creates drawer_audit_runtime with LOGIN, NOINHERIT, NOSUPERUSER, NOCREATEDB,
NOCREATEROLE, NOREPLICATION and NOBYPASSRLS. It has no role memberships. Grants
are limited to database CONNECT, public schema USAGE, migration catalog SELECT
and audit SELECT/INSERT. Public CREATE privileges are removed in this disposable
database. The test asserts actual current_user and role attributes; no injected
principal or owner connection substitutes for runtime database operations.

Readiness acceptance covers missing table grants, restoration, narrow column
grants, a missing required column grant and actual production-store ingestion.
Duplicate/conflict cases preserve correctly attributed Branch data. Mutation and
schema cases require PostgreSQL insufficient_privilege (42501), proving UPDATE,
DELETE, TRUNCATE, CREATE, ALTER, DROP and administrator role escalation are denied;
an immutability-trigger exception alone is not adequate privilege evidence.

Four network cases use that same restricted role through the actual Central
ingestion/readiness implementations and existing HTTPS/mTLS fixture. They cover
successful delivery, restart/lost-ACK replay, INSERT permission loss and SELECT
permission loss after commit. Publication remains pending while unavailable and
recovers by exact replay after restoration, preserving one immutable SQL row and
Branch physical/financial/order/print fingerprints. No physical transport runs.

## Boundaries

The restricted role belongs to the synthetic Central application, not a Branch
database login. This is not database row-level tenant isolation: the application
certificate/Branch authorization boundary remains responsible for Branch scope.
The preserved negative network cases still verify that boundary.

The normal gate compiles the host and runs offline protocol validation; native
PostgreSQL is explicitly invoked and needs its own complete clean-commit report.
See the [current matrix and commands](../testing/manual-drawer-postgres-acceptance.md).
Do not call an owner-role baseline report restricted-role acceptance.

These local trust-authenticated fixture roles are not production provisioning,
password/TLS policy, credential rotation, external connectivity, backup/restore,
crash durability or physical D13 acceptance. Branch38/Central4 and existing
default flags remain unchanged. D21.3 explicit approval is required before merge
for the production readiness/security change and verification work.
