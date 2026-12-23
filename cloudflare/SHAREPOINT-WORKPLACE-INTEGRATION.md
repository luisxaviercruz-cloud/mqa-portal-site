# MQA+ Digital Workplace resource — staged integration

## Approved policy (2026-12-23)
- Keep this MQA+ Portal and its Admin / User & Access Management workflow. Register the existing SharePoint Home Site at https://mcultural.sharepoint.com/ as an internal resource. No new site, login, employee database, or separate administrator.
- Approved active **paid employees** get basic read access (not edit or admin) to the Home Site after identity linking and successful provisioning. An invitation, email address, job title, or legacy role string is not sufficient proof of paid employment.
- Executive, HR, department and other restricted workspaces require the existing scoped approval process. A system administrator role is not blanket content access; board members, volunteers and ambassadors are not included by default.
- Preserve existing executive approval/no-self-approval rules, existing SharePoint permissions and audit process.

## Deployment blocker
This repository contains the Portal frontend, but not the current full deployed Portal Worker. Do not replace the Worker with this proposal or an older archived bundle. The migration is deliberately disabled; no app registration, tenant consent, role/group grant or D1 production migration is included. Implement and test the following contract in the current Worker, review the actual employee/assignment schema, then enable only in controlled staging.

## Required Worker contract v1
Both endpoints require valid server-side Portal session verification and must return Cache-Control: no-store. Never trust localStorage role strings, browser claims, supplied email addresses, or the UI as an authorization boundary.

1. GET /access-api/workplace-resources: apply existing user-access management view authorization and return only resources within the administrator's scope. Success shape: {ok:true,contract_version:1,resources:[{resource_id:"sharepoint_home",url:"https://mcultural.sharepoint.com/",access_policy:"approved_paid_employee",permission:"read",enabled:false,provisioning_verified:false}]}. Flags must reflect actual configuration and connector verification, not only existence of a row.
2. GET /access-api/my-workplaces: return only the authenticated user's resource entries, with {ok:true,contract_version:1,identity:{linked:true,verified:true,tenant_id:"<verified tid>",object_id:"<verified oid>"},resources:[{resource_id:"sharepoint_home",url:"https://mcultural.sharepoint.com/",access_policy:"approved_paid_employee",permission:"read",enabled:true,eligible:true,provisioning_status:"provisioned",actual_access_verified:true}]}. Require current server-verified Microsoft identity linked to the Portal account for the same session. Until implemented, fail closed. UI compares returned immutable Entra identifiers with the current MSAL account for presentation only, and hides the launcher if any requirement is absent or false. Existing Employee Workspace card visibility remains governed by the existing Portal roles; verify paid staff assignments map into that existing card before rollout.

## Backend implementation and rollout checklist
- Inspect deployed Worker and D1 schema. Reuse approved assignment records, actual paid employment status and active date/suspension checks. Obtain definitive employment data from HR/admin; fail closed if paid employment is not established. No automatic eligibility for executive, volunteer, board, or admin title alone.
- Implement Microsoft identity verification server-side: supported OAuth/OIDC flow with appropriate audience, issuer, tenant, signature, expiry, nonce/state and replay checks; bind authenticated Microsoft tenant and object IDs to authenticated Portal account through controlled, audited linking; enforce unique mapping and session binding. Never link using email alone.
- Inventory existing SharePoint site/group membership and permissions. Identify a narrowly scoped Home Site read mechanism, confirm what information is safe for all paid employees and preserve pre-existing grants. Review least-privilege Microsoft permissions, whether delegated or job-specific application access is needed, and obtain authorization before tenant consent or membership writes. No broad tenant-wide write grant by default.
- On final approved assignment/activation, enqueue idempotent Home Site read provisioning using verified identity; record status pending/provisioned/failed/revoked and audit actor, request, scope, target and external result. Verify actual read authorization before success. Failures do not grant or expose a shortcut; retry safely, reconcile drift and remove only system-managed entitlement on suspension/end. Do not remove independent existing permissions.
- Restricted workspace approvals must identify specific site and approved role; enforce department scope and existing executive review and audit rules independently.
- Test with staging paid staff, employees without approvals, volunteers, board members, mismatched Microsoft identities, suspended/ended users, direct SharePoint URLs and revocation. Ensure basic employee cannot edit Home Site or open HR/executive sites. Confirm existing approved users and pages unaffected, including existing single URL.
- After verified tests and approval, enable resource in staging, then production using normal release procedures. Source changes here are a draft; no live access is granted. Rollback: disable registry entry and launcher, stop new provisioning, revoke only entitlement introduced by integration after review; preserve other grants and audit history.

## Phase 2 backend policy checkpoint (staging, 2026-12-23)

`workplace-access-policy.mjs` implements the two read-only endpoint response contracts with injected server-only adapters. It is **not** the deployed Worker, a token verifier, an employment data source, an access-granting connector, or a production-ready migration. It will deny access or return an empty launcher response when any authoritative prerequisite is missing. It intentionally does not register a new login or employee directory. Configure no adapters until the verified deployed Worker and actual D1 schema are available.

### Adapter requirements

| Adapter | Must verify |
|---|---|
| `verifyPortalSession(request)` | Existing secure server verification of the live session and active account; return verified, active, user_id and opaque stable session_id. The frontend bearer token is never the session ID. |
| `canViewHomeResource(session)` | Existing admin authorization *and* scope for the Home Site registry; no authorization inferred from title or browser state. |
| `getHomeResource()` | Existing server registry row matches exact root site, policy and read permission; normalize D1 enabled to a real boolean. Disabled by default. |
| `verifyProvisioningReadiness(HOME)` | Verify specific authorized connector configuration and scope; cannot be a hardcoded true or a row-exists check. |
| `getVerifiedMicrosoftIdentity(session)` | Existing approved/unique link, current server-validated Microsoft sign-in bound to the same Portal user and session; expected tenant and immutable object ID; validated expiry. No email-only matching. |
| `getApprovedEmployment(userId)` | Authoritative, approved active **paid employment** record; explicit pay class, approval by another authorized reviewer, start date, end date (null for open-ended), verified approval history. No salary or personal identifiers returned by endpoint. |
| `getApprovedAssignments(userId)` | Verified active assignment(s), active position, category, approval request, authorized distinct reviewer, effective dates. Preserve existing approval restrictions, including separation of duties. |
| `getManagedHomeEntitlement(userId)` | Actual provisioning ledger: status provisioned; same tenant, object ID, user and exact home resource; unique system-managed entitlement ID. Do not claim ownership of pre-existing grants. |
| `verifyActualHomeRead(session,identity,entitlement,HOME)` | Current effective read access for this exact Microsoft identity and resource, and correlation to the managed grant; observation timestamp, not a cached assertion or a successful application-only site read. |

The checked-in D1 assignment migration contains status, approval and effective date fields, but **no paid employment attribute**. The frontend cannot infer paid status from a position title or legacy role. A verified HR/admin employment record and the live schema are prerequisites. Do not add an independent employee database in this draft. Null/missing/invalid dates or unverified approval fail closed; integration must normalize legitimate dates/statuses only with authoritative evidence.

Both endpoints are GET-only and accept no caller-supplied scope, identity, role or target. The policy handles unrelated paths by returning null; the live Worker's approved routing, CORS policy, and session handling must surround it without weakening the existing controls. The final employee response rechecks authorization, employment, identity and entitlement after the connector read; observations older than 60 seconds fail closed. No permission mutation, invitations, token issuance, role change, or deployment is performed by this module.

Reference: Microsoft identity platform [ID token claims](https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference), [OIDC](https://learn.microsoft.com/en-us/entra/identity-platform/v2-protocols-oidc); SharePoint [permission levels](https://learn.microsoft.com/en-us/sharepoint/understanding-permission-levels). Confirm the actual app registrations, approved identity flow, direct/effective permissions and read scope before designing the production write connector.

Run `node --test tests/*.test.*` — 19 passing frontend and server-policy tests using fabricated accounts and mocked adapters. No live end-to-end tests, signed-in identity validation, actual read provisioning or permission revocation have been completed. Keep this PR in draft.
