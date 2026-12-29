# MQA+ Department workspace approvals — manual records only

## Release scope
Existing MQA+ Admin Account Onboarding and Executive Review. New isolated Worker paths /access-api/workplace-admin/scope, /scope/employee, /scope/requests and /scope/decision. Place the exact four-path dispatch before the existing generic /access-api/ dispatch and append the overlay to the current Worker. Only the dedicated MQA_WORKPLACE_SCOPE_APPROVAL_ENABLED switch can enable this register; paid approval must already be enabled. No native membership, home provisioning, Microsoft permissions, licensing, HR changes, role assignments, session changes or navigation activation. No database schema changes are required. Department approvals are portal records, NOT native SharePoint grants. Existing disabled Home resource is a prerequisite.

## Initial mapped sites (verified site locations; approved by CEO)
- community_programs: Wellness & Fitness.
- events_development: Sponsorship; Latin Pride Project.
- volunteer_services_engagement: Volunteers Journey Hub; Volunteer Support.
- housing_support_services: no verified mapped site, no request choices.
- Staff, department director and coordinator require a current exact approved department assignment, verified paid employment, independently linked Microsoft identity, and a separate executive decision for each workspace. No self approval.
- Revocation addresses the exact scope record; does not change SharePoint membership. No native calls.

## Restricted workspace track — approved policy direction, design only
- Executive Hub: current CEO/COO or separately designated authorized executive, independently confirmed role and explicit workspace approval. Executive status does not authorize self-approval.
- HR Services: expressly designated HR handler/administrator and separately recorded HR authorization. Do not infer from employment, executive or departmental assignment; current HR role/authority mapping still requires confirmation.
- LGBTQIA+ Collective Action Group: independent coalition governance and its own member/working-group role approval. MQA+ department approval is not coalition authorization. Preserve existing coalition member access and separate native membership.
- All three excluded from new department routes/UI; no new restricted role, employee or access assignment. Restricted implementation needs verified role records and governance rules, separate review and negative permission checks. No production restricted approval/provisioning.
- Discovery must not be treated as an authorization boundary; actual SharePoint access and native proof are separate. Native discovery cannot be assumed to show only mapped sites.

## Tests and release checks
150 offline regression tests passed (127 previously existing plus 23 new). The two self-contained department tests use synthetic data only, and the previous paid overlay in tests/fixtures is a fixture, not a deployed change. Run Node 22+ with node:sqlite:
`node --test tests/workplace-department-scope.test.mjs tests/workplace-department-scope-ui.test.cjs`.
Check Worker editor diagnostics, default-off anonymous endpoint, signed-in existing approval sections, new mapped catalog/read-only empty review state, and layout after deploy. No live employee requests or decisions as tests. Retain previous Worker and Pages revisions for rollback. Local browser rendering unavailable; inspect live layout. 
