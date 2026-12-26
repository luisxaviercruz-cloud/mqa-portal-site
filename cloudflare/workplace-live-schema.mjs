// STAGING: adapted against the 7ee10ed8 production Worker and inspected D1 table definitions.
// No live queries here until explicitly wired. No grant, employee record, or identity-link mutations.
import { WORKPLACE_CATALOG } from './workplace-navigation-policy.mjs';
import { getMicrosoftSessionProof, bindMicrosoftSession } from './workplace-session-identity.mjs';
const guid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isGuid=x=>typeof x==='string'&&guid.test(x);
const validId=x=>typeof x==='string'&&x.length>0;
const normalizeSession=s=>s&&validId(s.session_id)&&validId(s.user_id)?{verified:true,active:true,session_id:s.session_id,user_id:s.user_id}:null;
const all=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results||[];
const one=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const activeAccount="lower(u.status)='active' AND u.email_verified=1";
const approvalAccount="lower(r.status)='active' AND r.email_verified=1";
const utcStamp=x=>typeof x==='string'?Date.parse(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(x)?x.replace(' ','T')+'Z':x):NaN;

// Existing approved Microsoft identity link: immutable tenant/object rather than email.
// Legacy explicit self-links still allow existing login, but do not authorize managed employee access.
export async function findApprovedMicrosoftLink(db,userId,tenantId,objectId,now=Date.now()){
 if(!validId(userId)||!isGuid(tenantId)||!isGuid(objectId)||!Number.isFinite(now))return null;
 const rows=await all(db,`SELECT a.id AS approved_link_id,m.user_id,m.tenant_id,m.object_id,a.created_at,m.linked_at
   FROM mqa_microsoft_identities m JOIN users u ON u.id=m.user_id
   JOIN mqa_microsoft_link_audit a ON a.user_id=m.user_id
    AND a.tenant_id=m.tenant_id AND a.object_id=m.object_id
    AND a.approved_by=m.linked_by AND a.action='approved'
   WHERE m.user_id=? AND m.tenant_id=? AND m.object_id=?
    AND m.linked_by<>m.user_id AND ${activeAccount}
   ORDER BY julianday(a.created_at) DESC,a.id DESC LIMIT 2`,userId,tenantId,objectId);
 // Audit and identity are bound to the same link; duplicate/ambiguous approval is not promoted.
 const r=rows[0];
 if(rows.length!==1||!(utcStamp(r.created_at)<=now)||!(utcStamp(r.linked_at)<=now)||utcStamp(r.created_at)<utcStamp(r.linked_at))return null;
 return {approved:true,approved_link_id:r.approved_link_id,user_id:r.user_id,tenant_id:r.tenant_id,object_id:r.object_id};
}

// Existing HR active employee/leadership classification is necessary, but not evidence of pay.
// Require a separate, current, explicitly approved paid record tied to exact existing personnel ID.
export async function getLiveApprovedEmployment(db,userId){
 const r=await one(db,`SELECT p.user_id,e.id AS approval_id,e.pay_class,e.status,e.approved_by,e.approved_at,e.starts_at,e.ends_at
  FROM mqa_workplace_paid_approvals e JOIN mqa_hr_personnel p ON p.id=e.personnel_id AND p.user_id=e.user_id
  JOIN users u ON u.id=e.user_id JOIN users r ON r.id=e.approved_by
  WHERE e.user_id=? AND p.status='active' AND p.current_classification IN ('E','LD')
   AND e.status='active' AND e.pay_class='paid' AND e.approved_by<>e.user_id AND e.approved_by<>e.requested_by
   AND ${activeAccount} AND ${approvalAccount} LIMIT 1`,userId);
 return r?{...r,approved_request_verified:true}:null;
}

// Match the existing invitation approval, acceptance, role and department to the assigned record.
// Don't infer approval from a job title, general role, email, or a membership record.
// Older manually entered assignments or requests without an exact match need separate Admin review.
export async function getLiveApprovedAssignments(db,userId){
 const candidates=await all(db,`SELECT a.id AS assignment_id,a.user_id,a.status,a.approved_by,a.approved_at,a.starts_at,a.ends_at,
    a.created_by,a.department_id,p.code AS position_code,p.category AS position_category,p.active AS position_active
  FROM mqa_access_assignments a JOIN mqa_access_positions p ON p.id=a.position_id
  JOIN users u ON u.id=a.user_id JOIN users r ON r.id=a.approved_by
  LEFT JOIN mqa_departments d ON d.id=a.department_id
  WHERE a.user_id=? AND a.status='active' AND p.active=1
   AND a.approved_at IS NOT NULL AND a.approved_by<>a.user_id AND a.approved_by<>a.created_by
   AND (a.department_id IS NULL OR d.active=1) AND ${activeAccount} AND ${approvalAccount}`,userId);
 const out=[];
 for(const a of candidates){
  const approvals=await all(db,`SELECT q.id
   FROM mqa_access_requests q JOIN mqa_access_invitations i
    ON i.id=CASE WHEN json_valid(q.requested_changes_json) THEN json_extract(q.requested_changes_json,'$.invitation_id') END
   JOIN mqa_access_audit l ON l.subject_user_id=i.user_id AND l.actor_user_id=i.user_id
    AND l.action='invitation_accepted'
    AND CASE WHEN json_valid(l.details_json) THEN json_extract(l.details_json,'$.invitation_id') END=i.id
   WHERE q.action='invite' AND q.status='approved' AND i.user_id=? AND i.accepted_at IS NOT NULL AND i.revoked_at IS NULL
     AND q.reviewed_by=? AND q.requested_by=? AND q.reviewed_by<>q.requested_by
     AND (q.subject_user_id IS NULL OR q.subject_user_id=i.user_id)
     AND q.reviewed_at IS NOT NULL AND julianday(q.reviewed_at)<=julianday(i.accepted_at)
     AND julianday(i.accepted_at)=julianday(?)
     AND CASE WHEN json_valid(q.requested_changes_json) THEN json_extract(q.requested_changes_json,'$.position_code') END=?
     AND ifnull(CASE WHEN json_valid(q.requested_changes_json) THEN json_extract(q.requested_changes_json,'$.department') END,'')=ifnull(?,'')
   LIMIT 2`,userId,a.approved_by,a.created_by,a.approved_at,a.position_code,a.department_id);
  // Actual production acceptance sets approved_at but no starts_at. That approval timestamp
  // is the earliest possible effective start for a verified accepted invitation.
  if(approvals.length===1)out.push({...a,position_active:a.position_active===1,approved_request_verified:true,approval_request_id:approvals[0].id,starts_at:a.starts_at??a.approved_at});
 }
 return out;
}

export async function getLiveApprovedWorkspaceScopes(db,userId){
 const rows=await all(db,`SELECT s.id AS approval_id,s.user_id,s.assignment_id,s.tenant_id,s.object_id,
    s.resource_id,s.status,s.minimum_permission,s.approved_by,s.approved_at,s.starts_at,s.ends_at
  FROM mqa_workplace_scope_approvals s
  JOIN mqa_access_assignments a ON a.id=s.assignment_id AND a.user_id=s.user_id
  JOIN mqa_microsoft_identities m ON m.user_id=s.user_id AND m.tenant_id=s.tenant_id AND m.object_id=s.object_id
  JOIN users u ON u.id=s.user_id JOIN users r ON r.id=s.approved_by
  WHERE s.user_id=? AND s.status='active' AND a.status='active'
   AND s.approved_by<>s.user_id AND s.approved_by<>s.requested_by AND ${activeAccount} AND ${approvalAccount}`,userId);
 return rows.filter(r=>Object.hasOwn(WORKPLACE_CATALOG,r.resource_id)).map(r=>({...r,url:WORKPLACE_CATALOG[r.resource_id],
  scope_verified:true,approved_request_verified:true}));
}

// Existing getSessionUser is the authoritative server session verifier.
// SharePoint proof must come from a separately authenticated, least-privilege server adapter;
// a missing adapter means no links, even for a valid Portal login and active assignment.
export function createLiveWorkplaceServices({env,getSessionUser,canViewHomeResource,sharePoint=null}){
 const db=env.DB,tenantId=env.MS_TENANT_ID;
 const resolveApprovedLink=(...args)=>findApprovedMicrosoftLink(db,...args);
 const verifyPortalSession=async request=>normalizeSession(await getSessionUser(request,env));
 return {tenantId,verifyPortalSession,canViewHomeResource:async session=>canViewHomeResource?canViewHomeResource(session):false,
  getHomeResource:async()=>{const r=await one(db,"SELECT resource_id,url,access_policy,permission,enabled FROM mqa_workplace_resources WHERE resource_id='sharepoint_home'");return r?{...r,enabled:r.enabled===1}:null;},
  getVerifiedMicrosoftIdentity:session=>getMicrosoftSessionProof({db,tenantId,resolveApprovedLink,session}),
  getApprovedEmployment:userId=>getLiveApprovedEmployment(db,userId),
  getApprovedAssignments:userId=>getLiveApprovedAssignments(db,userId),
  getApprovedWorkspaceScopes:userId=>getLiveApprovedWorkspaceScopes(db,userId),
  verifyProvisioningReadiness:async home=>sharePoint?.verifyProvisioningReadiness?await sharePoint.verifyProvisioningReadiness(home):false,
  getManagedHomeEntitlement:async userId=>sharePoint?.getManagedHomeEntitlement?await sharePoint.getManagedHomeEntitlement(userId):null,
  verifyActualHomeRead:async (...args)=>sharePoint?.verifyActualHomeRead?await sharePoint.verifyActualHomeRead(...args):null
 };
}

// Only invoked in the already verified Microsoft login branch after successful nonce verification.
// Must be feature-gated; older self links continue existing login without a Workplace proof.
export async function bindLiveMicrosoftSession({env,session,identity,now=Date.now()}){
 const db=env.DB,tenantId=env.MS_TENANT_ID;
 return bindMicrosoftSession({db,tenantId,session:normalizeSession(session),
  resolveApprovedLink:(...args)=>findApprovedMicrosoftLink(db,...args,now),
  assertion:{verified:true,consumedChallenge:true,tenant_id:identity.tenant_id,object_id:identity.object_id,expires_at:identity.expires_at},now});
}
