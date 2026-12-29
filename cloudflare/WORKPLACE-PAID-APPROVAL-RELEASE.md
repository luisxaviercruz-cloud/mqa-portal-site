# MQA+ Paid employee approval – isolated next phase (staged)

Existing production Admin baseline: Git blob `1292a040bd1b17cb7dfc07e01be220309ae53f09` (main). Prior active Cloudflare checkpoint: `97a23f29`, lifecycle preview enabled; existing connection verifier working; no native employee automation.

## Scope
The two existing Admin tabs, Account Onboarding and Executive Review, now have separate guarded paid-approval controls in this draft. Only authorized executives may call the dedicated fixed route family. A request records a human's confirmation of paid employment for an independently approved, current employee/leadership assignment; HR classification alone is not pay evidence. A different current CEO/COO (or verified founder/cofounder active designation) must decide. A requester/subject may not review their own proposal. No test records or employee approvals are inserted on deployment. Revocation records the withdrawal of paid and associated managed scope approvals only, not a native SharePoint removal.

The HR/Executive/department workspace approval step is deliberately not activated: exact business-purpose and role/department scope catalog approval is separate. Microsoft account creation, license assignment, identity binding, native membership, existing permissions and access automation are outside this release.

## Deployment gates
- **Do not merge or deploy without separate authorization.** Inspect current production Worker version and exact D1 metadata; if current state differs, rebase/retest. The previous shared schema-only fixture was removed by workspace maintenance; this phase uses the synthetic relevant-column fixture and actual staged migration definitions. No actual employee data is used.
- Add only this fixed route before the generic existing access-api dispatcher (leaving all existing connection, lifecycle, auth and other route logic intact):
```js
if (['/access-api/workplace-admin/paid','/access-api/workplace-admin/paid/employee','/access-api/workplace-admin/paid/requests','/access-api/workplace-admin/paid/decision'].includes(url.pathname)) {
  return await mqaWorkplacePaidApproval(request,env);
}
```
- Append `cloudflare/workplace-paid-approval-overlay.js`. It uses existing CORS, bearer and SHA256 helpers, does not call Microsoft, never writes session/HR/user/role/permission/native ledger rows, enforces current executive authorization and exact Home registration in the transactional D1 write guard. Existing approved invitation, exact role/department, active HR, and unique audit evidence rechecked inside the decision transaction; races roll back. No self request or decision, no scope route or generic site selector.
- Default off. Independent `MQA_WORKPLACE_PAID_APPROVAL_ENABLED=true` ONLY after approved clean deploy, strict off for existing stage/native-read/home-pilot-write flags. Both the existing lifecycle preview and connection-only flags remain unchanged.
- Leave UI hidden for non-executives and all form actions unavailable when service is disabled, unauthorized or unverified. Only an intentional refresh loads records. Deliberate confirmation before submissions and decisions. Browser testing with actual current production data must not submit any employee request or decision. Verify existing connection/lifecycle, reject anonymous requests, and inspect UI in both tabs. No ordinary employee pilot until separate identity/license/pilot approval.
- Rollback: disable only the paid approval switch immediately if necessary, then restore the verified prior UI/Worker if required; do not revert other concurrent changes or erase approval journal records.

## Tests
127 total offline regression checks passed (111 existing staging plus 16 new: 10 backend / 6 UI). New tests also pass independently from this branch using `node --test tests/workplace-paid-approval.test.mjs tests/workplace-paid-approval-ui.test.cjs` (Node with sqlite). The existing lifecycle implementation in tests/fixtures is a test-only reference copied from the previous deployed overlay, not new production code. Tested zero writes during reads, explicit flags, current authority, independent decisions, stale role/session/disabled registry races, paid record revocation, rejected requests, no native writes, UI authentication, stale response safeguards, and recorded candidate classification. Full browser visual checks not yet completed; the local Chromium executable was unavailable, so only VM/structural UI tests passed. No production deployment and no access changes in this phase until explicit approval.
