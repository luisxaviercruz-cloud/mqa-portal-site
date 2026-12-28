/* Presentation gates only: SharePoint and the Portal Worker enforce all access. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.MQAWorkplaceAccess = api;
})(typeof globalThis === 'object' ? globalThis : this, function () {
  'use strict';
  const homeUrl = 'https://mcultural.sharepoint.com/';
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const sameId = (a,b) => typeof a === 'string' && typeof b === 'string' && uuid.test(a) && uuid.test(b) && a.toLowerCase() === b.toLowerCase();
  const home = (r) => !!r && r.resource_id === 'sharepoint_home' &&
    r.url === homeUrl && r.access_policy === 'approved_paid_employee' && r.permission === 'read';
  function registryReady(result, resource) {
    return result?.ok === true && result?.contract_version === 1 && home(resource) &&
      resource.enabled === true && resource.provisioning_verified === true;
  }
  function canLaunchHome(result, account, tenantId) {
    const identity = result?.identity;
    if (!result || result.ok !== true || result.contract_version !== 1 || !identity ||
        identity.linked !== true || identity.verified !== true ||
        !sameId(identity.tenant_id, tenantId) || !sameId(account?.tenantId, tenantId) ||
        !sameId(identity.object_id, account?.idTokenClaims?.oid) ||
        !sameId(account?.idTokenClaims?.tid, tenantId)) return false;
    return Array.isArray(result.resources) && result.resources.some(r =>
      home(r) && r.enabled === true && r.eligible === true &&
      r.provisioning_status === 'provisioned' && r.actual_access_verified === true);
  }
  return Object.freeze({ registryReady, canLaunchHome });
});
