// STAGING MODULE — read-only role navigation; no live route or adapter is installed.
// Only call from the verified existing Worker with its authenticated session,
// identity-link, HR/assignment and scoped access-approval adapters.
import { eligiblePaidEmployee, handleWorkplaceAccess } from './workplace-access-policy.mjs';

const PATH='/access-api/my-workplace-navigation';
const ROOT='https://mcultural.sharepoint.com';
export const WORKPLACE_CATALOG=Object.freeze({
  executive:ROOT+'/sites/MQAExecutiveHub',
  coalition:ROOT+'/sites/LGBTQIACollectiveActionGroup',
  volunteers:ROOT+'/sites/VolunteersJourneyHub',
  hr:ROOT+'/sites/HR.Services',
  sponsorship:ROOT+'/sites/Sponsorship',
  'latin-pride':ROOT+'/sites/latinprideproject',
  'volunteer-support':ROOT+'/sites/Volunteer',
  wellness:ROOT+'/sites/Wellness.Fitness'
});
// These are catalog destinations only; presence is NOT an assignment or permission.
const nonempty=v=>typeof v==='string'&&v.trim().length>0;
const guid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sameGuid=(a,b)=>typeof a==='string'&&typeof b==='string'&&guid.test(a)&&guid.test(b)&&a.toLowerCase()===b.toLowerCase();
const stamp=v=>{
  if(typeof v!=='string')return NaN;
  const normalized=/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v)?v.replace(' ','T')+'Z':v;
  return /(Z|[+-]\d{2}:\d{2})$/i.test(normalized)?Date.parse(normalized):NaN;
};
const validSession=s=>s?.verified===true&&s.active===true&&nonempty(s.user_id)&&nonempty(s.session_id);
const sameSession=(a,b)=>validSession(a)&&validSession(b)&&a.user_id===b.user_id&&a.session_id===b.session_id;
const validIdentity=(i,s,tid,now)=>i?.verified===true&&i.linked===true&&i.user_id===s.user_id&&
  i.session_id===s.session_id&&sameGuid(i.tenant_id,tid)&&sameGuid(i.object_id,i.object_id)&&stamp(i.expires_at)>now;
const authorizedWindow=(r,now)=>{
  const start=stamp(r?.starts_at);
  return Number.isFinite(start)&&start<=now&&
    (r.ends_at===null||(stamp(r.ends_at)>now&&stamp(r.ends_at)>start));
};
const json=(status,data)=>new Response(JSON.stringify(data),{status,headers:{
  'Content-Type':'application/json; charset=utf-8',
  'Cache-Control':'no-store, private', 'Vary':'Authorization, Cookie'
}});
const deny=(status,error)=>json(status,{ok:false,contract_version:1,verified:false,error,resources:[]});
const unavailable=()=>deny(503,'Workplace navigation unavailable');

function scopedResources({session,identity,employment,assignments,scopes,now}){
  const eligible=new Map();
  for(const a of assignments){
    if(nonempty(a?.assignment_id)&&eligiblePaidEmployee({userId:session.user_id,employment,assignments:[a],now})){
      // An ambiguous duplicate authoritative assignment is not usable.
      if(eligible.has(a.assignment_id))eligible.set(a.assignment_id,null);
      else eligible.set(a.assignment_id,a);
    }
  }
  const resources=new Map();
  // A role title, department name, existing site membership, or URL alone never
  // creates a navigation entitlement. Every link needs separately approved scope
  // associated with this user's specific active paid assignment.
  for(const scope of scopes){
    const id=scope?.resource_id;
    if(!nonempty(id)||!Object.hasOwn(WORKPLACE_CATALOG,id)||
      !nonempty(scope.assignment_id)||!eligible.get(scope.assignment_id)||
      scope.url!==WORKPLACE_CATALOG[id]||scope.user_id!==session.user_id||
      !sameGuid(scope.tenant_id,identity.tenant_id)||!sameGuid(scope.object_id,identity.object_id)||
      scope.status!=='active'||scope.approved_request_verified!==true||scope.scope_verified!==true||
      !nonempty(scope.approval_id)||!nonempty(scope.approved_by)||scope.approved_by===session.user_id||
      !(stamp(scope.approved_at)<=now)||!authorizedWindow(scope,now)||
      scope.minimum_permission!=='read')continue;
    if(!resources.has(id)){
      resources.set(id,{resource_id:id,url:WORKPLACE_CATALOG[id],approved:true,active:true,
        scope_verified:true,assignment_id:scope.assignment_id,permission:'read'});
    }
  }
  return Array.from(resources.values()).sort((a,b)=>a.resource_id.localeCompare(b.resource_id));
}

/**
 * Employee navigation only. The existing /my-workplaces policy must confirm
 * paid eligibility + actual managed home read first. Existing independent
 * nonemployee/leadership access is NOT modified or revoked by this module.
 * Production wiring must explicitly preserve their approved navigation before
 * deployment. No caller-selected identity, group, site, scope, or role.
 *
 * getApprovedWorkspaceScopes(userId) is a required server-owned adapter: it checks
 * the authoritative approved scope, current role/department assignment, exact
 * target site, approval authorization, revocation and minimum read eligibility.
 * It may normalize an approved higher access level to minimum read for display;
 * that is not a grant of the underlying permission.
 *
 * Strong auth must come from the deployed existing middleware. The verified
 * assignment response is only UI input; the native site remains the security
 * boundary and SPFx verifies actual read separately for each visible link.
 */
export async function handleWorkplaceNavigation(request,services,clock=Date.now){
  const url=new URL(request.url);
  if(url.pathname!==PATH)return null;
  if(request.method!=='GET')return deny(405,'Method not allowed');
  if(url.search)return deny(400,'Unexpected query parameters');
  try{
    if(typeof services?.verifyPortalSession!=='function'||
       typeof services?.getApprovedWorkspaceScopes!=='function')return unavailable();
    const session=await services.verifyPortalSession(request);
    if(!validSession(session))return deny(401,'Sign-in required');

    // Reuse the existing paid-home policy, without a separate login or HTTP hop.
    // This is an internal Request for the policy module; headers never leave the Worker.
    const homeUrl=new URL('/access-api/my-workplaces',url.origin);
    const homeResponse=await handleWorkplaceAccess(new Request(homeUrl,{method:'GET',headers:request.headers}),services,clock);
    if(homeResponse?.status!==200)return deny(homeResponse?.status===401?401:503,'Workplace navigation unavailable');
    const home=await homeResponse.json();
    if(home?.ok!==true||home.contract_version!==1||home.identity?.verified!==true||
       !home.resources?.some(r=>r.resource_id==='sharepoint_home'&&r.eligible===true&&
          r.actual_access_verified===true&&r.provisioning_status==='provisioned'))
      return deny(403,'Workplace access not verified');

    const [employment,assignments,scopes]=await Promise.all([
      services.getApprovedEmployment(session.user_id),
      services.getApprovedAssignments(session.user_id),
      services.getApprovedWorkspaceScopes(session.user_id)
    ]);
    const freshSession=await services.verifyPortalSession(request);
    if(!sameSession(session,freshSession))return deny(401,'Sign-in required');
    const identity=await services.getVerifiedMicrosoftIdentity(freshSession);
    const now=clock();
    if(!Number.isFinite(now)||!validIdentity(identity,freshSession,services.tenantId,now)||
       !sameGuid(home.identity.tenant_id,identity.tenant_id)||!sameGuid(home.identity.object_id,identity.object_id)||
       !eligiblePaidEmployee({userId:freshSession.user_id,employment,assignments,now})||
       !Array.isArray(scopes))return deny(403,'Workplace access not verified');

    const resources=scopedResources({session:freshSession,identity,employment,assignments,scopes,now});
    // Short-lived, never cached. The approved SPFx adapter must refresh and hide
    // links on expiry; a current native permission check is still mandatory.
    // Bound validity by any relevant approval/effective-window expiry.
    // Do not extend an already-ended assignment or scope via snapshot caching.
    const effectiveEnds=[employment,...assignments,...scopes].map(r=>stamp(r?.ends_at))
      .filter(t=>Number.isFinite(t)&&t>now);
    const expiresAt=Math.min(now+30_000,stamp(identity.expires_at),...effectiveEnds);
    return json(200,{ok:true,contract_version:1,verified:true,tenant_id:identity.tenant_id,
      object_id:identity.object_id,observed_at:new Date(now).toISOString(),
      expires_at:new Date(expiresAt).toISOString(),resources});
  }catch{return unavailable();}
}
