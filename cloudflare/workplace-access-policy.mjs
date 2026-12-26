// STAGING MODULE — not a deployable Worker. Invoke only from the verified existing Worker,
// with its authenticated session middleware, authoritative DB adapters, and Microsoft connector.
// This module never grants access or writes data, and never trusts request-supplied role claims.
const HOME = Object.freeze({
  resource_id: 'sharepoint_home',
  url: 'https://mcultural.sharepoint.com/',
  access_policy: 'approved_paid_employee',
  permission: 'read'
});
const PATHS = new Set(['/access-api/workplace-resources', '/access-api/my-workplaces']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isGuid = x => typeof x === 'string' && UUID.test(x);
const guidEqual = (a,b) => isGuid(a) && isGuid(b) && a.toLowerCase() === b.toLowerCase();
const id = x => typeof x === 'string' && x.trim().length > 0;
const ts = x => {
  if (typeof x !== 'string') return NaN;
  // Existing D1 timestamps may use YYYY-MM-DD HH:mm:ss in UTC. Otherwise require timezone.
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(x)
    ? x.replace(' ', 'T') + 'Z' : x;
  if (!/(Z|[+-]\d{2}:\d{2})$/i.test(normalized)) return NaN;
  return Date.parse(normalized);
};
const datedApproval = (record, now) =>
  record?.approved_request_verified === true &&
  id(record.approved_by) && record.approved_by !== record.user_id &&
  Number.isFinite(ts(record.approved_at)) && ts(record.approved_at) <= now;
function withinWindow(record, now) {
  // An unknown start or invalid date is not an active employment/assignment.
  const start = ts(record?.starts_at);
  if (!Number.isFinite(start) || start > now) return false;
  if (record.ends_at === null) return true; // explicit open-ended record
  const end = ts(record.ends_at);
  return Number.isFinite(end) && end > now && end > start;
}
export function eligiblePaidEmployee({ userId, employment, assignments, now = Date.now() }) {
  return id(userId) && Number.isFinite(now) &&
    employment?.user_id === userId &&
    employment.status === 'active' && employment.pay_class === 'paid' &&
    datedApproval(employment, now) && withinWindow(employment, now) &&
    Array.isArray(assignments) && assignments.some(a =>
      a?.user_id === userId && a.status === 'active' &&
      a.position_active === true &&
      ['staff','department','executive'].includes(a.position_category) &&
      datedApproval(a, now) && withinWindow(a, now));
}
const matchesHome = r => r && Object.keys(HOME).every(k => r[k] === HOME[k]);
const activeSession = s => s?.verified === true && s.active === true &&
  id(s.user_id) && id(s.session_id);
const matchesIdentity = (i,s,tenant,now) =>
  i?.linked === true && i.verified === true && i.user_id === s.user_id &&
  i.session_id === s.session_id && guidEqual(i.tenant_id,tenant) && isGuid(i.object_id) &&
  Number.isFinite(ts(i.expires_at)) && ts(i.expires_at) > now;
const matchesEntitlement = (e,s,i) =>
  matchesHome(e) && e.user_id === s.user_id && guidEqual(e.tenant_id,i.tenant_id) &&
  guidEqual(e.object_id,i.object_id) && e.status === 'provisioned' &&
  e.managed_by === 'mqa_workplace' && id(e.provisioning_id);
const confirmedRead = (v,s,i,e,now) =>
  v?.actual_access_verified === true && matchesHome(v) && v.user_id === s.user_id &&
  guidEqual(v.tenant_id,i.tenant_id) && guidEqual(v.object_id,i.object_id) &&
  v.provisioning_id === e.provisioning_id &&
  Number.isFinite(ts(v.observed_at)) && ts(v.observed_at) <= now &&
  now - ts(v.observed_at) <= 60_000;
const json = (status, data) => new Response(JSON.stringify(data), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store', 'Vary': 'Authorization' }
});
const deny = (status,error) => json(status,{ok:false,contract_version:1,error});
const empty = () => json(200,{ok:true,contract_version:1,
  identity:{linked:false,verified:false},resources:[]});

/**
 * Returns null for unrelated routes; use existing Worker's router/CORS handling.
 * All adapters are server-only functions. They MUST derive scope and records from
 * verified existing authorization and authoritative data, never from request JSON,
 * query parameters, token decoding without validation, or email matching.
 * Adapters are deliberately not implemented pending a verified deployed Worker.
 * Endpoint only checks existing entitlement; provisioning/revocation is NOT implemented here.
 */
export async function handleWorkplaceAccess(request, services, clock = Date.now) {
  const path = new URL(request.url).pathname;
  if (!PATHS.has(path)) return null;
  if (request.method !== 'GET') return deny(405,'Method not allowed');
  // No caller-selected user, department, site, tenant, role, or permission.
  if (new URL(request.url).search) return deny(400,'Unexpected query parameters');
  try {
    if (!services || typeof services.verifyPortalSession !== 'function') return deny(503,'Workplace unavailable');
    const session = await services.verifyPortalSession(request);
    if (!activeSession(session)) return deny(401,'Sign-in required');
    if (path === '/access-api/workplace-resources') {
      if (await services.canViewHomeResource?.(session) !== true) return deny(403,'Access denied');
      const resource = await services.getHomeResource?.();
      if (!matchesHome(resource)) return json(200,{ok:true,contract_version:1,resources:[]});
      const configured = resource.enabled === true && isGuid(services.tenantId);
      // Readiness is a real server-side check, not the registry's enabled flag.
      const ready = configured && await services.verifyProvisioningReadiness?.(HOME) === true;
      return json(200,{ok:true,contract_version:1,resources:[{
        ...HOME,enabled:configured,provisioning_verified:ready
      }]});
    }
    const resource = await services.getHomeResource?.();
    if (!matchesHome(resource) || resource.enabled !== true || !isGuid(services.tenantId)) return empty();
    if (await services.verifyProvisioningReadiness?.(HOME) !== true) return empty();
    const identity = await services.getVerifiedMicrosoftIdentity?.(session);
    if (!matchesIdentity(identity,session,services.tenantId,clock())) return empty();
    const employment = await services.getApprovedEmployment?.(session.user_id);
    const assignments = await services.getApprovedAssignments?.(session.user_id);
    if (!eligiblePaidEmployee({userId:session.user_id,employment,assignments,now:clock()})) return empty();
    const entitlement = await services.getManagedHomeEntitlement?.(session.user_id);
    if (!matchesEntitlement(entitlement,session,identity)) return empty();
    // This must check actual, current SharePoint read permission for the same immutable identity.
    const proof = await services.verifyActualHomeRead?.(session,identity,entitlement,HOME);
    if (!confirmedRead(proof,session,identity,entitlement,clock())) return empty();
    // Read again after network check: suspension, account change, resource disablement or
    // entitlement removal during the operation must not produce a stale successful response.
    const [freshSession,freshResource,freshIdentity,freshEmployment,freshAssignments,freshEntitlement] =
      await Promise.all([services.verifyPortalSession(request),services.getHomeResource(),
        services.getVerifiedMicrosoftIdentity(session),services.getApprovedEmployment(session.user_id),
        services.getApprovedAssignments(session.user_id),services.getManagedHomeEntitlement(session.user_id)]);
    const now = clock();
    if (!activeSession(freshSession) || freshSession.user_id !== session.user_id ||
        freshSession.session_id !== session.session_id || !matchesHome(freshResource) ||
        freshResource.enabled !== true || !matchesIdentity(freshIdentity,session,services.tenantId,now) ||
        !guidEqual(freshIdentity.object_id,identity.object_id) ||
        !eligiblePaidEmployee({userId:session.user_id,employment:freshEmployment,assignments:freshAssignments,now}) ||
        !matchesEntitlement(freshEntitlement,session,freshIdentity) ||
        freshEntitlement.provisioning_id !== entitlement.provisioning_id ||
        !confirmedRead(proof,session,freshIdentity,freshEntitlement,now)) return empty();
    return json(200,{ok:true,contract_version:1,identity:{linked:true,verified:true,
      tenant_id:freshIdentity.tenant_id,object_id:freshIdentity.object_id},
      resources:[{...HOME,enabled:true,eligible:true,provisioning_status:'provisioned',
        actual_access_verified:true}]});
  } catch (_) {
    // Do not leak names, PII, tokens, connector internals, or backend errors.
    return deny(503,'Workplace unavailable');
  }
}
