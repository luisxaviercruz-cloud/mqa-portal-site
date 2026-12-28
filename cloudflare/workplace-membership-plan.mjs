// STAGING ONLY: pure, non-mutating planner for the existing MQA+ Admin worker.
// No network calls, no credentials, no new API routes, no employee or permission writes.
// Every input MUST be constructed by verified, authoritative server adapters.
import { eligiblePaidEmployee } from './workplace-access-policy.mjs';

export const HOME_SITE = Object.freeze({
  resource_id: 'sharepoint_home',
  site_id: 'mcultural.sharepoint.com,01669a98-2dbd-4cc0-b2fc-c3ba69856c18,620c607e-2702-48b6-8f28-0106cd8f9713',
  url: 'https://mcultural.sharepoint.com/',
  permission: 'read'
});
const guid = v => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const sameGuid = (a,b) => guid(a) && guid(b) && a.toLowerCase() === b.toLowerCase();
const nonempty = v => typeof v === 'string' && v.trim().length > 0;
const stamp = v => typeof v === 'string' && /(Z|[+-]\d{2}:\d{2})$/i.test(v) ? Date.parse(v) : NaN;
const recent = (v,now) => Number.isFinite(stamp(v)) && stamp(v) <= now && now-stamp(v)<=60_000;
const exactHome = v => v && Object.keys(HOME_SITE).every(k=>v[k]===HOME_SITE[k]);
const groupId = v => Number.isSafeInteger(v) && v > 0;
const result = (action,reason) => Object.freeze({action,reason});
const hold = reason => result('hold',reason);
const review = reason => result('manual-review',reason);
const matchesTarget = (v,config,event) => exactHome(v) &&
  v.group_id===config.group_id && sameGuid(v.tenant_id,config.tenant_id) &&
  v.user_id===event.user_id && sameGuid(v.object_id,event.object_id);

/**
 * Authoritative event adapter: distinct authorized reviewer, approved request,
 * immutable user/tenant/object and committed workflow event. It must verify the
 * paid-employee approval for grant or an actual approved suspension/end/revocation
 * for remove (not absence of HR data). The exact group must be designated for this
 * integration; never use the generic Visitors group or an arbitrary caller name.
 * groupProof and membership are fresh observations from the exact scoped connector.
 * A verified ledger ownership receipt is REQUIRED for revocation; if independent
 * re-grant or ownership ambiguity cannot be excluded, adapter sets ownership_verified
 * false. This planner cannot itself verify identity, provenance, or authorize writes.
 */
export function planHomeMembership({config,event,groupProof,membership,ledger,
  employment,assignments,identity,session,now=Date.now()}={}) {
  if (!Number.isFinite(now) || !exactHome(config) || config?.enabled!==true ||
      config?.connector_ready!==true || !guid(config?.tenant_id) || !groupId(config?.group_id))
    return hold('Resource or verified connector not ready');
  if (!event || !['grant','revoke'].includes(event.action) || event.verified!==true ||
      event.approved_request_verified!==true || event.approver_authorized!==true ||
      !nonempty(event.event_id) || !nonempty(event.approved_request_id) ||
      !nonempty(event.user_id) || !nonempty(event.approved_by) ||
      event.user_id===event.approved_by || !sameGuid(event.tenant_id,config.tenant_id) ||
      !guid(event.object_id) || !Number.isFinite(stamp(event.approved_at)) ||
      stamp(event.approved_at)>now)
    return hold('No verified approved workflow event');
  if (!exactHome(groupProof) || groupProof.group_id!==config.group_id ||
      !sameGuid(groupProof.tenant_id,config.tenant_id) ||
      groupProof.integration_dedicated!==true || groupProof.read_only_verified!==true ||
      groupProof.owner_only_membership!==true || groupProof.self_join_disabled!==true ||
      !recent(groupProof.observed_at,now))
    return hold('Scope or permission group not independently verified');
  if (!matchesTarget(membership,config,event) || membership.verified!==true ||
      typeof membership.present!=='boolean' || !recent(membership.observed_at,now))
    return hold('Current direct membership unknown');
  if (ledger!=null && (!matchesTarget(ledger,config,event) ||
      ledger.managed_by!=='mqa_workplace' || !nonempty(ledger.provisioning_id)))
    return review('Ledger does not match authorized target');
  const managed = ledger?.status==='provisioned' && ledger.ownership_verified===true &&
    nonempty(ledger.exact_write_receipt_id);
  if (event.action==='revoke') {
    if (event.revocation_basis_verified!==true ||
        !['employment-ended','employment-suspended','assignment-revoked','identity-link-revoked','paid-approval-revoked'].includes(event.reason))
      return hold('Revocation not authoritatively established');
    if (!ledger) return result('preserve','No integration-managed grant');
    if (ledger.status==='revoked' && membership.present===false)
      return result('no-change','Already revoked');
    if (!managed) return review('Cannot prove integration ownership of the grant');
    // An existing independent grant is never removed. Remove only the direct
    // member entry that this integration can prove it originally provisioned.
    if (membership.present && membership.managed_entry_verified!==true)
      return review('Current membership provenance is ambiguous');
    return membership.present ? result('propose-revoke','Verified managed grant; approved revocation') :
      result('record-absent','Verified managed ledger; member already absent');
  }
  if (identity?.linked!==true || identity.verified!==true || identity.user_id!==event.user_id ||
      !sameGuid(identity.tenant_id,event.tenant_id) || !sameGuid(identity.object_id,event.object_id) ||
      !session || session.verified!==true || session.active!==true || session.user_id!==event.user_id ||
      !nonempty(session.session_id) || identity.session_id!==session.session_id ||
      !(stamp(identity.expires_at)>now))
    return hold('A current verified Microsoft session and approved link are required');
  if (!eligiblePaidEmployee({userId:event.user_id,employment,assignments,now}))
    return hold('Approved active paid employment and assignment required');
  if (ledger==null) {
    if (membership.present) return result('preserve','Existing membership is not integration-owned');
    return result('propose-add','Verified paid employee and direct membership absent');
  }
  // Any pending or uncertain outcome is reconciled by an operator, never retried
  // as an untracked write; revoked grants require a new approved lifecycle record.
  if (!managed) return review('Existing lifecycle record needs reconciliation');
  if (!membership.present) return review('Managed membership absent; reconcile drift');
  if (membership.managed_entry_verified!==true)
    return review('Current membership provenance is ambiguous');
  return result('propose-verify','Existing managed membership; verify effective read');
}
