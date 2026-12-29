# MQA+ Employee Access Lifecycle — production read-only checkpoint

Date: 2026-12-28 (America/New_York).

## Installed and verified

- Existing MQA+ portal User & Access Management → Permissions & Audit. Frontend commit on main: `b3179f1cdcb6266cd2375d5a83f0bb2bcf0a4680`.
- Current production Cloudflare Worker: `mqa-portal`. Before deployment: `97d4955a`. Code-only version: `49fcd379`. Production settings version: `97a23f29`, Ready at 100% traffic.
- Production settings: `MQA_WORKPLACE_LIFECYCLE_PREVIEW_ENABLED=true`. The existing connection-only switch remains unchanged. Stage/native read/home pilot write switches are absent (off); the registered Home Site is disabled for managed provisioning.
- Existing API root still returned online, `portal-auth-3`.
- Authenticated executive explicitly clicked Run access review; completed, zero lifecycle records in the reviewed tables and zero access changes or recorded managed memberships. This does not mean zero organization employees or zero independent SharePoint memberships.
- Anonymous GET to the endpoint returned only Sign-in required. Existing connection verification returned PASS for the Home Site and dedicated read group, employee provisioning remains disabled.
- No grant/removal, employee/HR record, role, license, app registration, or SharePoint permission change was made.

## Surgical source changes
The pre-deployment current Worker was copied using the existing Cloudflare editor; no full production source or credentials are in this repository. Exact byte-for-byte editor comparison confirmed only the following additions:
1. Before the existing generic `/access-api/` dispatcher, add:
```js
    // Fixed, executive-only read-only lifecycle review; no employee writes.
    if (url.pathname === '/access-api/workplace-admin/lifecycle-preview') {
      return await mqaWorkplaceLifecyclePreview(request, env);
    }
```
2. Append `cloudflare/workplace-lifecycle-production-overlay.js` (commit `095115869b69c63167c322b5ead17b452046cf71`). The closure uses existing bearer hash and CORS helpers, read-only current executive session verification before/after, aggregate SQL and no provider/native requests. Independent switch defaults off and strictly requires all employee flags off. Only fixed GET, no query parameters, no private individual record data, no write APIs.
3. The existing TypeScript editor diagnosed a number-vs-bigint comparison in the prior active source; deployment initially stopped. With separate approval, added documentation comments ONLY to the existing `maskFor` and `isReadOnly` declarations:
```js
/** @param {number[]} kinds @returns {bigint} */
const maskFor=kinds=>kinds.reduce((m,i)=>m|(1n<<BigInt(i-1)),0n);
/** @param {bigint} mask */
const isReadOnly=mask=>(mask&required)===required&&(mask&~allowedRead)===0n;
```
The declarations are not adjacent in the existing code. All intervening code was preserved. Removing the two annotations and the lifecycle additions reproduced the exact prior Worker. Editor showed no problems after the comments-only adjustment. 256 offline comparison cases confirmed unchanged mask results.

## Checks and rollback
159 offline tests passed (including exact production schema-only fixtures, 4 dedicated overlay checks, synthetic identity/approval/access examples, strict switches, revocation during read, no writes, no native requests, no PII). 28 frontend structural and VM tests previously passed. Tests used synthetic records, not employee data. No live ordinary employee or role-change proof yet.
To stop the preview independently, remove or set ONLY `MQA_WORKPLACE_LIFECYCLE_PREVIEW_ENABLED=false` in the existing Worker settings, preserving connection verification and other bindings. Use version `49fcd379` for code with preview off; prior baseline `97d4955a` if full rollback is needed after reviewing any intervening production changes. Do not roll back blindly or deploy the old hash-pinned full staged candidate.

## Next phase gates
Keep automatic provisioning, native membership changes, and separate HR/executive/department workspace access disabled. Establish the independently reviewed paid employee and scope approval workflow first; test functional independent approvals and role checks, then use an authorized non-admin Microsoft test identity with an appropriate license, separately approved, to verify Home-only read, restricted workspace denial, and safe managed-only removal. Never use an executive's privileged account as evidence of ordinary employee access. Separate explicit authorization required for any pilot membership or license change.
