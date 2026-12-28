// Staging: same MQA+ Portal Worker/D1, not an external service or new portal.
// The only wireable public functionality is READ verification. The internal
// pilot methods are NOT exposed via HTTP, a cron, an approval callback, or login.
import {HOME_SITE,planHomeMembership} from './workplace-membership-plan.mjs';
import {approvedHomeProvisioning,createNativeHomeConnector,createSharePointTokenProvider,createHomeProofAdapter} from './workplace-sharepoint-connector.mjs';
import {getLiveApprovedEmployment,getLiveApprovedAssignments,findApprovedMicrosoftLink} from './workplace-live-schema.mjs';
import {getMicrosoftSessionProof} from './workplace-session-identity.mjs';
import {eligiblePaidEmployee} from './workplace-access-policy.mjs';
const guid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const isGuid=v=>typeof v==='string'&&guid.test(v);
const sameGuid=(a,b)=>isGuid(a)&&isGuid(b)&&a.toLowerCase()===b.toLowerCase();
const id=v=>typeof v==='string'&&v.length>0&&v.length<=160;
const num=v=>Number.isSafeInteger(v)&&v>0&&v<=2147483647;
const when=clock=>new Date(clock()).toISOString();
const stamp=v=>Date.parse(v);
const one=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const all=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results||[];
const changed=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).run())?.meta?.changes===1;
const result=(status,reason)=>Object.freeze({status,reason});
const shapeRow=row=>row&&({...HOME_SITE,access_policy:'approved_paid_employee',user_id:row.user_id,tenant_id:row.tenant_id,
 object_id:row.object_id,group_id:row.site_group_id,principal_id:row.site_principal_id,provisioning_id:row.id,
 approval_request_id:row.approval_request_id,approval_decision_id:row.approval_decision_id,status:row.status,
 managed_by:'mqa_workplace',exact_write_receipt_id:row.add_receipt_id});
async function approvedRequest(db,requestId,userId,kind){
 if(!id(requestId)||!id(userId))return null;
 const rows=await all(db,`SELECT q.* FROM mqa_workplace_approval_requests q
 JOIN mqa_access_audit a ON a.subject_user_id=q.subject_user_id AND a.actor_user_id=q.reviewed_by
  AND a.action='workplace_request_approved' AND json_valid(a.details_json)
  AND json_extract(a.details_json,'$.request_id')=q.id AND json_extract(a.details_json,'$.kind')=q.kind
 WHERE q.id=? AND q.subject_user_id=? AND q.kind=? AND q.status='approved'
  AND q.reviewed_by<>q.requested_by AND q.reviewed_by<>q.subject_user_id AND q.requested_by<>q.subject_user_id
  AND q.decision_id IS NOT NULL AND q.reviewed_at IS NOT NULL LIMIT 2`,requestId,userId,kind);
 return rows.length===1?rows[0]:null;
}
export async function readManagedHomeEntitlement(db,{userId,groupId,tenantId}){
 if(!id(userId)||!num(groupId)||!isGuid(tenantId))return null;
 const row=await one(db,`SELECT p.* FROM mqa_workplace_home_provisioning p
 JOIN mqa_workplace_paid_approvals e ON e.id=p.approval_request_id AND e.user_id=p.user_id AND e.status='active' AND e.pay_class='paid'
 JOIN mqa_workplace_approval_requests q ON q.id=e.id AND q.decision_id=p.approval_decision_id
   AND q.status='approved' AND q.kind='paid_confirm' AND q.subject_user_id=p.user_id
 WHERE p.user_id=? AND p.site_group_id=? AND p.tenant_id=? AND p.status='provisioned' AND p.add_receipt_id IS NOT NULL
 AND q.reviewed_by=e.approved_by AND q.requested_by=e.requested_by AND q.reviewed_at=e.approved_at LIMIT 1`,userId,groupId,tenantId);
 if(!row||!isGuid(row.add_receipt_id)||!await approvedRequest(db,row.approval_request_id,userId,'paid_confirm'))return null;
 return shapeRow(row);
}
/** Default OFF. No credential imports/network on missing configuration.
 * Only use the separate connector certificate in Cloudflare secret storage.
 * Never reuse the existing Portal user-login Microsoft app. */
export function configuredHomeConnector(env,{fetcher=fetch,clock=Date.now}={}){
 if(env.MQA_WORKPLACE_NATIVE_READ_ENABLED!=='true')return null;
 const tenantId=env.MQA_WORKPLACE_SPO_TENANT_ID,appId=env.MQA_WORKPLACE_SPO_APP_ID;
 const approved=approvedHomeProvisioning(env);
 if(!approved||!sameGuid(tenantId,env.MS_TENANT_ID)||!sameGuid(tenantId,approved.tenant_id)||
    !sameGuid(appId,approved.app_id)||sameGuid(appId,env.MS_CLIENT_ID))return null;
 const groupId=Number(env.MQA_WORKPLACE_HOME_GROUP_ID),ownerId=Number(env.MQA_WORKPLACE_HOME_GROUP_OWNER_ID);
 if(groupId!==approved.group_id||ownerId!==approved.owner_id||Number(env.MQA_WORKPLACE_HOME_READ_ROLE_ID)!==approved.read_role_id)return null;
 try{
  const config={...HOME_SITE,tenant_id:tenantId,group_id:groupId,owner_id:ownerId,
   read_role_id:Number(env.MQA_WORKPLACE_HOME_READ_ROLE_ID),read_high:env.MQA_WORKPLACE_HOME_READ_HIGH,
   read_low:env.MQA_WORKPLACE_HOME_READ_LOW,aad_issuer:env.MQA_WORKPLACE_SPO_AAD_ISSUER,
   home_page_path:env.MQA_WORKPLACE_HOME_PAGE_PATH,exclusive_group_verified:env.MQA_WORKPLACE_HOME_GROUP_REVIEWED==='true',enabled:true,connector_ready:true,
   write_enabled:env.MQA_WORKPLACE_HOME_PILOT_WRITE_ENABLED==='true'};
  const tokenForSharePoint=createSharePointTokenProvider({tenantId,appId,certificateSha256:env.MQA_WORKPLACE_SPO_CERT_SHA256,
   privateKeyPem:env.MQA_WORKPLACE_SPO_PRIVATE_KEY_PEM,fetcher,clock});
  return {config,native:createNativeHomeConnector({config,tokenForSharePoint,fetcher,clock})};
 }catch{return null;}
}
export function createConfiguredHomeProof(env,options={}){
 const connector=configuredHomeConnector(env,options);
 if(!connector)return null;
 return createHomeProofAdapter({native:connector.native,clock:options.clock??Date.now,
  readEntitlement:userId=>readManagedHomeEntitlement(env.DB,{userId,groupId:connector.config.group_id,tenantId:connector.config.tenant_id})});
}
// Re-read all existing authoritative paid + identity + role state from D1,
// never a posted role, UPN, email or caller-selected workspace.
async function grantContext(db,config,session,clock){
 if(session?.verified!==true||session.active!==true||!id(session.user_id)||!id(session.session_id))return null;
 const now=clock();
 const registration=await one(db,"SELECT enabled,url,permission,access_policy FROM mqa_workplace_resources WHERE resource_id='sharepoint_home'");
 if(registration?.enabled!==1||registration.url!==HOME_SITE.url||registration.permission!=='read'||registration.access_policy!=='approved_paid_employee')return null;
 const identity=await getMicrosoftSessionProof({db,tenantId:config.tenant_id,session,now,
  resolveApprovedLink:(...args)=>findApprovedMicrosoftLink(db,...args,now)});
 const employment=await getLiveApprovedEmployment(db,session.user_id);
 if(!identity||!employment)return null;
 const q=await approvedRequest(db,employment.approval_id,session.user_id,'paid_confirm');
 if(!q||q.reviewed_by!==employment.approved_by||q.reviewed_at!==employment.approved_at||!isGuid(q.decision_id)||
  !(stamp(q.reviewed_at)<=now))return null;
 const assignments=(await getLiveApprovedAssignments(db,session.user_id)).filter(a=>a.assignment_id===q.assignment_id&&a.approval_request_id===q.role_proof_id);
 if(!eligiblePaidEmployee({userId:session.user_id,employment,assignments,now}))return null;
 const event={action:'grant',verified:true,approved_request_verified:true,approver_authorized:true,
  event_id:q.decision_id,approved_request_id:q.id,user_id:session.user_id,approved_by:q.reviewed_by,
  approved_at:q.reviewed_at,tenant_id:identity.tenant_id,object_id:identity.object_id};
 return {identity,employment,assignments,session,event};
}
const exactContext=(a,b)=>a&&b&&a.event.approved_request_id===b.event.approved_request_id&&a.event.event_id===b.event.event_id&&
 sameGuid(a.identity.tenant_id,b.identity.tenant_id)&&sameGuid(a.identity.object_id,b.identity.object_id);
const review=async(db,operationId,clock)=>{try{await changed(db,"UPDATE mqa_workplace_home_provisioning SET status='manual_review',updated_at=? WHERE id=? AND status IN ('pending_add','pending_remove')",when(clock),operationId);}catch{}};
const activeLedger=(db,userId)=>one(db,"SELECT * FROM mqa_workplace_home_provisioning WHERE user_id=? AND status<>'revoked' LIMIT 1",userId);
/**
 * Internal pilot only: named employee and recorded site-local principal ID must
 * be supplied by approved environment configuration, not any HTTP request.
 * Operator must separately confirm the pilot. Do not wire this to page loads.
 * Once a D1 claim exists, timeout or ambiguity is quarantined; no remote retry.
 */
export async function executeHomePilotGrant({env,session,connector,clock=Date.now}){
 const db=env.DB,config=connector?.config,native=connector?.native,principalId=Number(env.MQA_WORKPLACE_HOME_PILOT_PRINCIPAL_ID);
 if(env.MQA_WORKPLACE_HOME_PILOT_WRITE_ENABLED!=='true'||env.MQA_WORKPLACE_HOME_PILOT_USER_ID!==session?.user_id||
    !num(principalId)||config?.write_enabled!==true||!native)return result('hold','Pilot disabled or not the designated employee');
 let op=null;
 try{
  const ctx=await grantContext(db,config,session,clock);
  if(!ctx)return result('hold','No current paid approval and Microsoft session');
  const target={...HOME_SITE,user_id:session.user_id,tenant_id:ctx.identity.tenant_id,object_id:ctx.identity.object_id,
   group_id:config.group_id,principal_id:principalId};
  const row=await activeLedger(db,session.user_id);
  if(row)return result('manual_review','Existing lifecycle must be reconciled; no duplicate operation');
  const groupProof=await native.inspectGroup(),membership=await native.membership(target);
  const plan=planHomeMembership({config,event:ctx.event,groupProof,membership,identity:ctx.identity,employment:ctx.employment,
   assignments:ctx.assignments,session,now:clock()});
  if(plan.action!=='propose-add')return result(plan.action,plan.reason);
  // Claim exact approval, current paid record and verified Microsoft session in one
  // INSERT. Unique active person/object/principal/approval prevent concurrent adds.
  const candidate=crypto.randomUUID(),at=when(clock);
  const ok=await changed(db,`INSERT INTO mqa_workplace_home_provisioning(id,user_id,tenant_id,object_id,approval_request_id,approval_decision_id,
    site_group_id,site_principal_id,status,requested_at,updated_at)
   SELECT ?,q.subject_user_id,?,?,q.id,q.decision_id,?,?,'pending_add',?,?
   FROM mqa_workplace_approval_requests q JOIN mqa_workplace_paid_approvals e ON e.id=q.id AND e.user_id=q.subject_user_id
   JOIN mqa_hr_personnel p ON p.id=e.personnel_id AND p.user_id=e.user_id
   JOIN mqa_workplace_session_identities i ON i.session_id=? AND i.user_id=q.subject_user_id
   JOIN auth_sessions_v2 s ON s.id=i.session_id AND s.user_id=i.user_id
   JOIN users u ON u.id=i.user_id
   JOIN mqa_microsoft_identities m ON m.user_id=i.user_id AND m.tenant_id=i.tenant_id AND m.object_id=i.object_id
   WHERE q.id=? AND q.decision_id=? AND q.subject_user_id=? AND q.status='approved' AND q.kind='paid_confirm'
   AND e.status='active' AND p.status='active' AND p.current_classification IN ('E','LD')
   AND lower(u.status)='active' AND u.email_verified=1 AND s.revoked_at IS NULL
   AND julianday(s.expires_at)>julianday(?) AND julianday(i.expires_at)>julianday(?)
   AND i.tenant_id=? AND i.object_id=? AND EXISTS(SELECT 1 FROM mqa_workplace_resources r WHERE r.resource_id='sharepoint_home' AND r.enabled=1)
   ON CONFLICT DO NOTHING`,candidate,target.tenant_id,target.object_id,target.group_id,target.principal_id,at,at,session.session_id,
     ctx.event.approved_request_id,ctx.event.event_id,session.user_id,at,at,target.tenant_id,target.object_id);
  if(!ok)return result('hold','Approval/session changed or operation already exists');
  op=candidate;
  if(!exactContext(ctx,await grantContext(db,config,session,clock))){await review(db,op,clock);return result('manual_review','Approval changed before native request');}
  const receipt=await native.change(target,'add');
  if(receipt?.verified!==true||receipt.action!=='add'||receipt.present!==true||!isGuid(receipt.request_id))throw Error('uncertain');
  // Even a 2xx is not a grant until the connector confirms actual native read.
  // If approval raced the remote call, leave an auditable uncertain state, alert
  // operator and do not expose access as provisioned. Do not silently retry.
  const current=await grantContext(db,config,session,clock);
  if(!exactContext(ctx,current)){
   await changed(db,"UPDATE mqa_workplace_home_provisioning SET status='manual_review',add_receipt_id=?,add_confirmed_at=?,updated_at=? WHERE id=? AND status='pending_add'",
    receipt.request_id,when(clock),when(clock),op);
   return result('manual_review','Native write succeeded but eligibility changed; operator must reconcile immediately');
  }
  if(!await changed(db,"UPDATE mqa_workplace_home_provisioning SET status='provisioned',add_receipt_id=?,add_confirmed_at=?,updated_at=? WHERE id=? AND status='pending_add'",
    receipt.request_id,when(clock),when(clock),op))throw Error('uncertain');
  return result('provisioned','Managed Home read verified');
 }catch{if(op)await review(db,op,clock);return result('manual_review','Unverified native outcome; must reconcile before retry');}
}
/**
 * Internal explicit paid revocation pilot. This deliberately cannot revoke
 * without fresh provenance verified by an independent authoritative native audit
 * adapter. SharePoint direct membership alone does not prove who added it.
 * No production audit adapter is provided: default is manual review.
 */
export async function executeHomePilotRevoke({env,userId,requestId,connector,verifyOwnership,clock=Date.now}){
 const db=env.DB,config=connector?.config,native=connector?.native;
 if(env.MQA_WORKPLACE_HOME_PILOT_WRITE_ENABLED!=='true'||env.MQA_WORKPLACE_HOME_PILOT_USER_ID!==userId||
    config?.write_enabled!==true||!native)return result('hold','Pilot disabled or not designated employee');
 let op=null;
 try{
  const row=await activeLedger(db,userId),q=await approvedRequest(db,requestId,userId,'paid_revoke');
  if(!row||row.status!=='provisioned'||!q||q.target_approval_id!==row.approval_request_id||!isGuid(row.add_receipt_id)||!isGuid(q.decision_id)||
     await getLiveApprovedEmployment(db,userId))return result('hold','No exact approved revocation of managed entitlement');
  if(row.site_group_id!==config.group_id||!sameGuid(row.tenant_id,config.tenant_id))return result('manual_review','Managed scope changed');
  const target=shapeRow(row);
  const groupProof=await native.inspectGroup(),membership=await native.membership(target);
  const ownership=typeof verifyOwnership==='function'?await verifyOwnership(target,membership,when(clock)):null;
  const owns=ownership?.verified===true&&ownership.provisioning_id===row.id&&ownership.receipt_id===row.add_receipt_id&&
   ownership.principal_id===row.site_principal_id&&ownership.group_id===row.site_group_id&&sameGuid(ownership.object_id,row.object_id)&&
   stamp(ownership.observed_at)<=clock()&&clock()-stamp(ownership.observed_at)<=60000;
  const plan=planHomeMembership({config,event:{action:'revoke',verified:true,approved_request_verified:true,approver_authorized:true,
   event_id:q.decision_id,approved_request_id:q.id,user_id:userId,approved_by:q.reviewed_by,approved_at:q.reviewed_at,
   tenant_id:row.tenant_id,object_id:row.object_id,revocation_basis_verified:true,reason:'paid-approval-revoked'},
   groupProof,membership:{...membership,managed_entry_verified:owns},ledger:{...target,ownership_verified:owns},now:clock()});
  if(!['propose-revoke','record-absent'].includes(plan.action))return result(plan.action,plan.reason);
  // Lock only the precise managed row and approved revocation. No site user delete,
  // no other membership/group edits, no removal of independent access.
  const locked=await changed(db,`UPDATE mqa_workplace_home_provisioning SET status='pending_remove',revoke_request_id=?,updated_at=?
   WHERE id=? AND status='provisioned' AND approval_request_id=? AND EXISTS(SELECT 1 FROM mqa_workplace_approval_requests q
   WHERE q.id=? AND q.status='approved' AND q.kind='paid_revoke' AND q.target_approval_id=?) AND NOT EXISTS(
   SELECT 1 FROM mqa_workplace_paid_approvals e WHERE e.user_id=? AND e.status='active')`,requestId,when(clock),row.id,row.approval_request_id,requestId,row.approval_request_id,userId);
  if(!locked)return result('hold','Revocation or paid status changed');
  op=row.id;
  const fresh=await native.membership(target);
  const proof=await verifyOwnership(target,fresh,when(clock));
  if(proof?.verified!==true||proof.provisioning_id!==row.id||proof.receipt_id!==row.add_receipt_id||
    proof.principal_id!==row.site_principal_id||proof.group_id!==row.site_group_id||!sameGuid(proof.object_id,row.object_id)||
    !(stamp(proof.observed_at)<=clock()&&clock()-stamp(proof.observed_at)<=60000)||
    !await approvedRequest(db,requestId,userId,'paid_revoke')||await getLiveApprovedEmployment(db,userId))throw Error('uncertain');
  let receipt=null;
  if(fresh.present){
   const remote=await native.change(target,'remove');
   if(remote?.verified!==true||remote.action!=='remove'||remote.present!==false||!isGuid(remote.request_id))throw Error('uncertain');
   receipt=remote.request_id;
  }
  if(!await changed(db,"UPDATE mqa_workplace_home_provisioning SET status='revoked',remove_receipt_id=?,remove_confirmed_at=?,updated_at=? WHERE id=? AND status='pending_remove'",receipt,when(clock),when(clock),row.id))throw Error('uncertain');
  return result('revoked','Managed Home group membership absent; independent site access unchanged');
 }catch{if(op)await review(db,op,clock);return result('manual_review','Unverified revocation outcome; reconcile before retry');}
}

