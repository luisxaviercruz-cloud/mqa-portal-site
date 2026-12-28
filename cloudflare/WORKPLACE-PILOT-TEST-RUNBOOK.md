# MQA+ Workplace — isolated pilot test
Status: planning and offline validation only. This runbook is not authority to grant access, purchase a license, change existing users, or enable automation.

## Test identity boundary
Use a separate, clearly labeled test-only internal Microsoft Entra member under the MQA+ organizational tenant, not an executive identity or existing employee account. Start with sign-in disabled, no groups, directory roles, license or SharePoint site grants. The administrator controls credential setup via Microsoft's secure UI; no temporary password, recovery secret, token, tenant object ID or screenshot of a credential in Git or chat. No new mailbox, license purchase, external invitation, or automatic enrollment unless separately approved.

Do not enter the synthetic test person as a paid employee in production HR/payroll, assign a personnel number, create a genuine employment approval, or use a special exception to the paid employee policy. A Microsoft user account is not evidence of employment or approval. The existing native integration stays disabled. Keep actual employee records, executive roles, unrelated memberships and current site content unchanged.

## Verification sequence
Record PASS, FAIL, BLOCKED or NOT RUN per test. A simulated test is never evidence of a native Microsoft access result.

| Gate | Check | Expected outcome |
|---|---|---|
| 1 — identity | Organization admin verifies the exact new test account in correct tenant; inspect account status, groups and directory roles | Disabled; no assigned groups/roles; no license or workspace grant |
| 2 — baseline | Review the root site's inherited and uniquely permissioned content, the dedicated employee Read group, broad tenant grants and the private workspaces. Do not inspect staff HR files with the test identity | No unintended broad or sensitive access; if review is incomplete, stop |
| 3 — sign-in | After separate approval to enable temporarily, set credential and MFA through secure Microsoft UI; confirm available eligible license and approve assignment if required | Only named operator controls test identity, with standard MFA/security; no added administrative permissions; no unexpected cost |
| 4 — negative native test | Use a distinct signed-in browser session for the ordinary test identity, with no group grant | No unapproved access to the Home or any restricted workspace; if tenant-wide permissions already grant access, flag as a finding rather than claiming denial |
| 5 — simulated approval | Use an isolated schema-only test database with synthetic records, synthetic Microsoft connector responses, and no production bindings or credentials | Nonemployee pilot is denied; two distinct authorized reviewers and exact synthetic paid/role/identity proofs required for synthetic grant |
| 6 — limited native read | Only after a separate named-account, exact Home-only time-limited authorization and content review, add test identity to the existing designated Read group using approved admin process; no additional workspace or employee records | Signed-in test user can read the intended dashboard, not edit it; HR, Executive and unapproved department sites denied by actual permissions |
| 7 — removal | With separately approved removal, remove only the test membership created during Gate 6, then recheck fresh session and disable test sign-in after use | No retained pilot-managed Home access; unrelated membership and role state preserved; sign-in disabled |
| 8 — rollout gate | Review native sign-in, actual permission evidence, synthetic approval results, current Worker baseline, reviewed deployment and independent approvals for a real employee | No automatic production grants until actual eligible employee, verified current consent, a current deployment candidate and separately authorized end-to-end pilot are available |

The temporary manually approved native read check is not a proof of automated provisioning or a replacement for an approved genuine paid-employee pilot. Do not store a manual grant as an automated managed entitlement. Do not use actual HR, customer or confidential employee data in a test environment.

## Stop conditions
- Unexpected existing access, auto-added groups, sign-in under wrong tenant, or any elevated role.
- Missing approved license/credential, broad content permission, a failing restrictive-workspace check, or unknown membership provenance.
- Any missing independent approval, ambiguous grant/removal receipt, or required production Worker change not separately authorized.
- Any evidence of permission change affecting another account. Do not compensate by changing unrelated permissions.

Record only safe test outcomes and redacted timestamps in a private audit location; do not commit live user IDs, login or employee records. Current offline suite: 141 passed, including the new isolated no-employment test in synthetic and inspected-schema fixtures. No native pilot grant or rollout verified by these tests.

## Existing Admin onboarding UI checkpoint

Main branch commit bb40e93fc7f268078616b6f14b6003054260169b updates the already existing User & Access Management → Account Onboarding form only. It adds the controlled four-department selector, role-dependent guidance, the proposed Workplace access summary, and preserves the existing executive-review request endpoint and payload, department request handoff, board-member-at-large fields, connection verification, and employee preview images. Director/coordinator requests require a department; board positions clear department; ambassador selects Events & Development and remains unpaid. Staff and volunteers may leave the department empty when not proposing a department-specific assignment. Staff-classification requests do not count as paid-employment approval. The UI is informational and preparatory; the backend remains the permission authority. No test account invitation, HR record, paid approval, license, group membership, deployment of the provisioning Worker, or feature-flag change is part of this UI change.

25 targeted offline JavaScript/structural checks passed and 141 existing offline backend regressions passed. Local graphical browser smoke testing was unavailable; the actual published UI must be checked before claiming a live result. The existing draft's older Admin HTML must not overwrite this current main branch page; rebase the reviewed UI integrations against main at deployment time.

## Employee lifecycle reconciliation checkpoint

Staged an independently default-off executive-only GET preview at `/access-api/workplace-admin/lifecycle-preview`, using the existing Worker, approval journal, paid/role/identity records and Home ledger. It runs one read-only D1 SELECT snapshot, with no Microsoft requests, schedule, employee changes, database migration or permission writes. It requires `MQA_WORKPLACE_LIFECYCLE_PREVIEW_ENABLED=true`, the exact disabled Home registration, and all three employee automation flags off. The route rechecks the signed-in executive's current authorization before and after the query. Only aggregate counts and observation time are exposed. This is not a deployed route.

- Awaiting approval / approval or role review / identity review: no grant.
- Grant candidate: existing portal evidence appears complete; a separately verified live Microsoft identity, site-local principal, dedicated group and fresh effective-access checks are still required. No grant is queued or attempted by the preview.
- Recorded managed membership: check native access, not a claim of permission.
- Eligibility changed or paid revocation pending: prioritize explicit review; no implied revocation approval.
- Approved paid revocation: check fresh independent native provenance for the precise existing managed receipt; never remove independent access.
- Pending or uncertain writes: quarantine; no automatic retry; recorded revoked is only a ledger state.

Offline synthetic regression: 111/111 tests passed, including seven new lifecycle-preview integration tests (default-off, executive-only, disabled registration, pending approval, exact audit, changed role/identity, revocation, uncertain outcomes, non-mutating). The prior inspected-schema fixture was not rerun in this checkpoint because the shared schema-only scratch file was not present. No employee data was uploaded. No tenant permissions or live account changes.

Before live preview deployment, regenerate the candidate from the current production Worker (the existing hash-pinned generator is intentionally for an older baseline; do not deploy its old output). Confirm the live D1 schema, re-run the exact-schema regression, review the diff, and test the existing Admin integration. The live restricted native pilot remains blocked until appropriate license availability or a separately approved eligible account, actual baseline permissions, and an independent native provenance verifier are available. No license purchase/assignment, native membership change, cron activation or automatic grant/removal is authorized by this checkpoint.
