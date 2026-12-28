// Staging only. Existing MQA+ executive approval authority; no Microsoft writes.
import {getLiveApprovedAssignments,getLiveApprovedEmployment,findApprovedMicrosoftLink} from './workplace-live-schema.mjs';
import {eligiblePaidEmployee} from './workplace-access-policy.mjs';
import {WORKPLACE_CATALOG} from './workplace-navigation-policy.mjs';
import {readHomeReview} from './workplace-home-review.mjs';
import {lifecyclePreviewEnabled,readLifecyclePreview} from './workplace-lifecycle-preview.mjs';
import {probeAuthorizedHomeConnection} from './workplace-sharepoint-connector.mjs';
const BASE='/access-api/workplace-admin';
const KINDS=['paid_confirm','scope_confirm','paid_revoke','scope_revoke'];
const all=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results||[];
const one=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const bind=(db,sql,...args)=>db.prepare(sql).bind(...args);
const response=(status,data)=>new Response(JSON.stringify(data),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store'}});
const fail=(status,error)=>response(status,{ok:false,error});
const success=(data,status=200)=>response(status,{ok:true,native_provisioning:'not_connected',...data});
const id=x=>typeof x==='string'&&x.length>0&&x.length<=160;
const clean=x=>typeof x==='string'?x.trim():'';
const requestFields=['subject_user_id','kind','assignment_id','resource_id','target_approval_id','reason','confirmed'];
const active="lower(status)='active' AND email_verified=1";
const executiveSql=(userExpr,timeExpr)=>`(EXISTS(SELECT 1 FROM user_roles ur JOIN roles rr ON rr.id=ur.role_id WHERE ur.user_id=${userExpr} AND lower(replace(replace(rr.name,' ','_'),'-','_')) IN ('ceo','coo')) OR EXISTS(SELECT 1 FROM mqa_access_assignments a JOIN mqa_access_positions p ON p.id=a.position_id WHERE a.user_id=${userExpr} AND a.status='active' AND p.active=1 AND p.code IN ('founder_ceo','cofounder_coo') AND (a.starts_at IS NULL OR julianday(a.starts_at)<=julianday(${timeExpr})) AND (a.ends_at IS NULL OR julianday(a.ends_at)>julianday(${timeExpr}))))`;
const existingTarget={paid_revoke:'mqa_workplace_paid_approvals',scope_revoke:'mqa_workplace_scope_approvals'};
function invalid(msg='The requested access is no longer eligible or verified.'){throw Object.assign(new Error(msg),{status:409})}
async function actorAuthority({env,getSessionUser,getUserRoles},request){
 const user=await getSessionUser(request,env);
 if(!id(user?.user_id)||!id(user?.session_id))return null;
 const account=await one(env.DB,"SELECT id FROM users WHERE id=? AND "+active,user.user_id);
 if(!account)return null;
 const roles=(await getUserRoles(env,user.user_id)).map(r=>String(r).toLowerCase().replace(/[\s-]+/g,'_'));
 // Re-use the current Admin executive authority; do not promote ordinary Administrator.
 const founder=roles.includes('ceo')||roles.includes('coo')||!!(await one(env.DB,"SELECT 1 AS allowed FROM mqa_access_assignments a JOIN mqa_access_positions p ON p.id=a.position_id WHERE a.user_id=? AND a.status='active' AND p.active=1 AND p.code IN ('founder_ceo','cofounder_coo') AND (a.starts_at IS NULL OR julianday(a.starts_at)<=julianday('now')) AND (a.ends_at IS NULL OR julianday(a.ends_at)>julianday('now')) LIMIT 1",user.user_id));
 return {id:user.user_id,session_id:user.session_id,executive:founder,viewer:founder||roles.includes('administrator')||roles.includes('system_administrator')};
}
// Independently gated, read-only connection verification. No paid approval,
// staged ledger, native membership or employee access activation is needed.
// Never respond with credentials, raw provider errors or full connector evidence.
export async function handleWorkplaceConnectionCheck(request,services,clock=Date.now){
 const {env}=services,url=new URL(request.url);
 if(url.pathname!==BASE+'/connection-check')return null;
 if(env.MQA_WORKPLACE_CONNECTION_CHECK_ENABLED!=='true')return fail(404,'Connection check unavailable');
 if(url.search||request.method!=='GET')return fail(request.method!=='GET'?405:400,'Only the fixed read-only connection check is supported');
 const employeeFlagsOff=()=>['MQA_WORKPLACE_STAGE_ENABLED','MQA_WORKPLACE_NATIVE_READ_ENABLED','MQA_WORKPLACE_HOME_PILOT_WRITE_ENABLED'].every(k=>env[k]!=='true');
 if(!employeeFlagsOff())return fail(409,'Connection check requires employee automation flags to remain off');
 try{
  const actor=await actorAuthority(services,request);
  if(!actor)return fail(401,'Sign-in required');
  if(!actor.executive)return fail(403,'Executive authorization required');
  async function current(){
   const at=new Date(clock()).toISOString();
   return !!await one(env.DB,`SELECT 1 AS allowed FROM auth_sessions_v2 ss JOIN users u ON u.id=ss.user_id
    WHERE ss.id=? AND ss.user_id=? AND ss.revoked_at IS NULL AND julianday(ss.expires_at)>julianday(?)
    AND lower(u.status)='active' AND u.email_verified=1 AND ${executiveSql('ss.user_id','?')}`,actor.session_id,actor.id,at,at,at);
  }
  if(!await current())return fail(403,'Executive authorization changed');
  // Production routes do not accept or pass a caller-provided fetcher/probe.
  // Injectable internal callback is for offline tests only.
  const proof=await (services.probe??probeAuthorizedHomeConnection)(env);
  if(!await current())return fail(403,'Executive authorization changed');
  if(!employeeFlagsOff()||env.MQA_WORKPLACE_CONNECTION_CHECK_ENABLED!=='true')return fail(409,'Connection check configuration changed');
  if(proof?.read_only_verified!==true||proof.owner_only_membership!==true||proof.self_join_disabled!==true||
     typeof proof.home_page_path!=='string'||!/^\/SitePages\/[A-Za-z0-9][A-Za-z0-9 _.-]{0,150}\.aspx$/i.test(proof.home_page_path)||
     proof.home_page_path.includes('..')||![proof.read_high,proof.read_low].every(x=>typeof x==='string'&&/^\d{1,10}$/.test(x)&&Number(x)<=0xffffffff))
   return fail(503,'Connection check could not verify Home Site metadata');
  return success({connection_check:{source:'worker_native_metadata',verified:true,employee_access_enabled:false,
   home_page_path:proof.home_page_path,read_high:proof.read_high,read_low:proof.read_low,observed_at:new Date(clock()).toISOString()}});
 }catch{return fail(503,'Connection check unavailable or native metadata could not be verified');}
}
// Independently gated executive self-check. Not an employee eligibility decision
// or permission proof: executive access is never used to validate an ordinary employee.
export async function handleWorkplacePilotReadiness(request,services,clock=Date.now){
 const {env}=services,url=new URL(request.url);
 if(url.pathname!==BASE+'/pilot-readiness')return null;
 const enabled=()=>env.MQA_WORKPLACE_PILOT_READINESS_ENABLED==='true';
 const automationOff=()=>['MQA_WORKPLACE_STAGE_ENABLED','MQA_WORKPLACE_NATIVE_READ_ENABLED','MQA_WORKPLACE_HOME_PILOT_WRITE_ENABLED'].every(k=>env[k]!=='true');
 if(!enabled())return fail(404,'Pilot readiness unavailable');
 if(url.search||request.method!=='GET')return fail(request.method!=='GET'?405:400,'Only the fixed read-only self-check is supported');
 if(!automationOff())return fail(409,'Pilot readiness requires employee automation flags to remain off');
 try{
  const actor=await actorAuthority(services,request);
  if(!actor)return fail(401,'Sign-in required');
  if(!actor.executive)return fail(403,'Executive authorization required');
  const db=env.DB;
  async function current(){
   const at=new Date(clock()).toISOString();
   return !!await one(db,`SELECT 1 AS allowed FROM auth_sessions_v2 ss JOIN users u ON u.id=ss.user_id
    WHERE ss.id=? AND ss.user_id=? AND ss.revoked_at IS NULL AND julianday(ss.expires_at)>julianday(?)
    AND lower(u.status)='active' AND u.email_verified=1 AND ${executiveSql('ss.user_id','?')}`,actor.session_id,actor.id,at,at,at);
  }
  if(!await current())return fail(403,'Executive authorization changed');
  const now=clock();
  const home=await one(db,"SELECT resource_id,url,access_policy,permission,enabled FROM mqa_workplace_resources WHERE resource_id='sharepoint_home'");
  if(!(home?.url==='https://mcultural.sharepoint.com/'&&home.access_policy==='approved_paid_employee'&&home.permission==='read'&&home.enabled===0))
   return fail(409,'Disabled Home Site registration could not be verified');
  const personnel=await one(db,"SELECT 1 AS found FROM mqa_hr_personnel WHERE user_id=? AND status='active' AND current_classification IN ('E','LD')",actor.id);
  const assignments=(await getLiveApprovedAssignments(db,actor.id)).filter(a=>permittedAssignment(actor.id,a,now));
  const identities=await all(db,"SELECT tenant_id,object_id FROM mqa_microsoft_identities WHERE user_id=? AND tenant_id=?",actor.id,env.MS_TENANT_ID);
  const link=identities.length===1?await findApprovedMicrosoftLink(db,actor.id,identities[0].tenant_id,identities[0].object_id,now):null;
  const employment=await getLiveApprovedEmployment(db,actor.id);
  // Separate the current paid approval from role and identity; this is only an
  // informational checklist, not authorization to act on a checkmarked item.
  const stamp=x=>typeof x==='string'&&(/Z$|[+-]\d{2}:\d{2}$/i.test(x)||/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(x))
   ?Date.parse(x.includes(' ')?x.replace(' ','T')+'Z':x):NaN;
  const paid=!!(employment?.approved_request_verified===true&&employment.user_id===actor.id&&
   employment.status==='active'&&employment.pay_class==='paid'&&employment.approved_by!==actor.id&&
   stamp(employment.approved_at)<=now&&stamp(employment.starts_at)<=now&&
   (employment.ends_at===null||stamp(employment.ends_at)>now));
  const requests=await one(db,"SELECT count(*) AS n FROM mqa_workplace_approval_requests WHERE subject_user_id=? AND status='pending'",actor.id);
  const ledger=await one(db,"SELECT count(*) AS n FROM mqa_workplace_home_provisioning WHERE user_id=? AND status<>'revoked'",actor.id);
  if(!await current())return fail(403,'Executive authorization changed');
  if(!enabled()||!automationOff())return fail(409,'Pilot readiness configuration changed');
  return response(200,{ok:true,pilot_readiness:{
   scope:'signed_in_executive_only',account_verified:true,home_registration_disabled:true,employee_automation_off:true,
   hr_record_present:!!personnel,approved_assignment_present:assignments.length>0,approved_link_present:!!link,
   current_paid_approval_present:paid,pending_request_present:Number(requests.n)>0,managed_home_record_present:Number(ledger.n)>0,
   employee_access_verified:false,pilot_write_allowed:false,requires_separate_nonadmin_test:true,
   observed_at:new Date(clock()).toISOString()}});
 }catch{return fail(503,'Pilot readiness unavailable');}
}
// Independent read-only executive preview. No staged approval or Microsoft write routes
// need to be enabled; never return individual employees or native permission evidence.
export async function handleWorkplaceLifecyclePreview(request,services,clock=Date.now){
 const {env}=services,url=new URL(request.url);
 if(url.pathname!==BASE+'/lifecycle-preview')return null;
 if(!lifecyclePreviewEnabled(env))return fail(404,'Lifecycle preview unavailable');
 if(url.search||request.method!=='GET')return fail(request.method!=='GET'?405:400,'Only the fixed read-only lifecycle preview is supported');
 try{
  const actor=await actorAuthority(services,request);
  if(!actor)return fail(401,'Sign-in required');
  if(!actor.executive)return fail(403,'Executive authorization required');
  async function current(){
   const at=new Date(clock()).toISOString();
   return !!await one(env.DB,`SELECT 1 AS allowed FROM auth_sessions_v2 ss JOIN users u ON u.id=ss.user_id
    WHERE ss.id=? AND ss.user_id=? AND ss.revoked_at IS NULL AND julianday(ss.expires_at)>julianday(?)
    AND lower(u.status)='active' AND u.email_verified=1 AND ${executiveSql('ss.user_id','?')}`,actor.session_id,actor.id,at,at,at);
  }
  if(!await current())return fail(403,'Executive authorization changed');
  const preview=await readLifecyclePreview(env,clock());
  if(!await current())return fail(403,'Executive authorization changed');
  if(!lifecyclePreviewEnabled(env))return fail(409,'Lifecycle preview configuration changed');
  return response(200,{ok:true,lifecycle_preview:preview});
 }catch{return fail(503,'Lifecycle preview unavailable');}
}
const permittedAssignment=(userId,a,now)=>eligiblePaidEmployee({userId,assignments:[a],employment:{user_id:userId,status:'active',pay_class:'paid',approved_request_verified:true,approved_by:a.approved_by,approved_at:a.approved_at,starts_at:a.starts_at,ends_at:a.ends_at},now});
async function snapshot(db,tenant,d,now){
 const u=d.subject_user_id;
 if(d.kind.endsWith('_revoke')){
  const target=await one(db,"SELECT * FROM "+existingTarget[d.kind]+" WHERE id=? AND user_id=? AND status='active'",d.target_approval_id,u);
  if(!target)invalid('Managed approval is absent or already revoked.');
  return {target_approval_id:target.id,resource_id:target.resource_id??null,assignment_id:target.assignment_id??null,personnel_id:target.personnel_id??null};
 }
 const personnel=await one(db,"SELECT p.id FROM mqa_hr_personnel p JOIN users u ON u.id=p.user_id WHERE p.user_id=? AND p.status='active' AND p.current_classification IN ('E','LD') AND lower(u.status)='active' AND u.email_verified=1",u);
 if(!personnel)invalid('Active employee or leadership HR record is required.');
 const assignments=(await getLiveApprovedAssignments(db,u)).filter(a=>permittedAssignment(u,a,now));
 const a=assignments.find(a=>a.assignment_id===d.assignment_id);
 if(!a)invalid('A current, independently approved role assignment is required.');
 const common={personnel_id:personnel.id,assignment_id:a.assignment_id,position_code:a.position_code,department_id:a.department_id??null,role_proof_id:a.approval_request_id};
 if(d.kind==='paid_confirm'){
  const prior=await one(db,"SELECT id,status FROM mqa_workplace_paid_approvals WHERE user_id=? OR personnel_id=?",u,personnel.id);
  if(prior?.status==='active')invalid('Paid employment already has a managed approval.');
  return {...common,target_approval_id:prior?.id??null};
 }
 if(!Object.hasOwn(WORKPLACE_CATALOG,d.resource_id))invalid('Choose a registered workspace.');
 const paid=await getLiveApprovedEmployment(db,u);
 if(!eligiblePaidEmployee({userId:u,employment:paid,assignments:[a],now}))invalid('Paid employee approval is required first.');
 const identity=await one(db,'SELECT tenant_id,object_id FROM mqa_microsoft_identities WHERE user_id=? AND tenant_id=?',u,tenant);
 const link=identity&&await findApprovedMicrosoftLink(db,u,identity.tenant_id,identity.object_id,now);
 if(!link)invalid('An independently approved Microsoft identity link is required.');
 const prior=await one(db,"SELECT id,status FROM mqa_workplace_scope_approvals WHERE user_id=? AND assignment_id=? AND resource_id=? AND tenant_id=? AND object_id=?",u,a.assignment_id,d.resource_id,link.tenant_id,link.object_id);
 if(prior?.status==='active')invalid('This exact workspace already has a managed approval.');
 return {...common,resource_id:d.resource_id,tenant_id:link.tenant_id,object_id:link.object_id,paid_approval_id:paid.approval_id,identity_proof_id:link.approved_link_id,target_approval_id:prior?.id??null};
}
const columns=['personnel_id','assignment_id','resource_id','tenant_id','object_id','target_approval_id','paid_approval_id','position_code','department_id','role_proof_id','identity_proof_id'];
async function readAdmin(db,actor){
 // Existing admin role gets connection status only, not HR/access request details.
 if(!actor.executive)return {can_review:false,can_request:false,people:[],requests:[],resources:[]};
 const people=await all(db,`SELECT u.id,u.first_name,u.last_name,p.id AS personnel_id,p.status AS hr_status
  FROM users u LEFT JOIN mqa_hr_personnel p ON p.user_id=u.id
  WHERE (lower(u.status)='active' AND u.email_verified=1 AND p.status='active' AND p.current_classification IN ('E','LD'))
  OR EXISTS(SELECT 1 FROM mqa_workplace_paid_approvals e WHERE e.user_id=u.id AND e.status='active')
  OR EXISTS(SELECT 1 FROM mqa_workplace_scope_approvals s WHERE s.user_id=u.id AND s.status='active')
  ORDER BY u.last_name,u.first_name LIMIT 300`);
 const requests=await all(db,`SELECT q.id,q.kind,q.subject_user_id,q.assignment_id,q.position_code,q.department_id,q.resource_id,q.reason,q.status,q.requested_by,q.requested_at,q.reviewed_by,q.reviewed_at,u.first_name,u.last_name
 FROM mqa_workplace_approval_requests q JOIN users u ON u.id=q.subject_user_id ORDER BY (q.status='pending') DESC,q.requested_at DESC LIMIT 150`);
 return {can_request:true,can_review:true,current_user_id:actor.id,people,requests,resources:Object.keys(WORKPLACE_CATALOG)};
}
async function employeeDetail(db,actor,userId,now){
 if(!actor.executive||!id(userId)||userId===actor.id)return fail(403,'Executive authorization required');
 const p=await one(db,`SELECT u.id,u.first_name,u.last_name FROM users u WHERE u.id=? AND (
 EXISTS(SELECT 1 FROM mqa_hr_personnel p WHERE p.user_id=u.id AND p.status='active' AND p.current_classification IN ('E','LD') AND lower(u.status)='active' AND u.email_verified=1)
 OR EXISTS(SELECT 1 FROM mqa_workplace_paid_approvals e WHERE e.user_id=u.id AND e.status='active')
 OR EXISTS(SELECT 1 FROM mqa_workplace_scope_approvals s WHERE s.user_id=u.id AND s.status='active'))`,userId);
 if(!p)return fail(404,'Employee or managed approval not found');
 p.assignments=(await getLiveApprovedAssignments(db,p.id)).filter(a=>permittedAssignment(p.id,a,now)).map(a=>({assignment_id:a.assignment_id,position_code:a.position_code,department_id:a.department_id}));
 p.paid=await one(db,"SELECT id FROM mqa_workplace_paid_approvals WHERE user_id=? AND status='active'",p.id);
 p.scopes=await all(db,"SELECT id,assignment_id,resource_id FROM mqa_workplace_scope_approvals WHERE user_id=? AND status='active'",p.id);
 return success({employee:p});
}
function audit(db,actor,subject,action,requestId,kind,decisionId=null){
 // Decision audit is conditional on this exact successful compare-and-set.
 const details=JSON.stringify({request_id:requestId,kind,native_provisioning:'not_connected'});
 return decisionId?bind(db,`INSERT INTO mqa_access_audit(id,actor_user_id,subject_user_id,action,details_json)
 SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM mqa_workplace_approval_requests WHERE id=? AND decision_id=?)`,crypto.randomUUID(),actor,subject,action,details,requestId,decisionId):
 bind(db,'INSERT INTO mqa_access_audit(id,actor_user_id,subject_user_id,action,details_json) VALUES(?,?,?,?,?)',crypto.randomUUID(),actor,subject,action,details);
}
// SQL guards close races between verification and D1 batch commit. Exact approved invitation,
// account, position, department, HR, identity and employment must still exist.
const roleGuard=`EXISTS(SELECT 1 FROM mqa_access_assignments a JOIN mqa_access_positions p ON p.id=a.position_id
 JOIN users u ON u.id=a.user_id JOIN users r ON r.id=a.approved_by
 JOIN mqa_access_requests q ON q.id=mqa_workplace_approval_requests.role_proof_id
 JOIN mqa_access_invitations i ON i.id=CASE WHEN json_valid(q.requested_changes_json) THEN json_extract(q.requested_changes_json,'$.invitation_id') END
 JOIN mqa_access_audit l ON l.subject_user_id=i.user_id AND l.actor_user_id=i.user_id AND l.action='invitation_accepted' AND CASE WHEN json_valid(l.details_json) THEN json_extract(l.details_json,'$.invitation_id') END=i.id
 WHERE a.id=mqa_workplace_approval_requests.assignment_id AND a.user_id=mqa_workplace_approval_requests.subject_user_id
 AND a.status='active' AND p.active=1 AND p.category IN ('staff','department','executive') AND p.code=mqa_workplace_approval_requests.position_code
 AND ifnull(a.department_id,'')=ifnull(mqa_workplace_approval_requests.department_id,'')
 AND (a.department_id IS NULL OR EXISTS(SELECT 1 FROM mqa_departments WHERE id=a.department_id AND active=1))
 AND julianday(a.approved_at)<=julianday(mqa_workplace_approval_requests.reviewed_at) AND julianday(coalesce(a.starts_at,a.approved_at))<=julianday(mqa_workplace_approval_requests.reviewed_at)
 AND (a.ends_at IS NULL OR julianday(a.ends_at)>julianday(mqa_workplace_approval_requests.reviewed_at))
 AND lower(u.status)='active' AND u.email_verified=1 AND lower(r.status)='active' AND r.email_verified=1
 AND q.action='invite' AND q.status='approved' AND q.reviewed_by=a.approved_by AND q.requested_by=a.created_by AND q.reviewed_by<>q.requested_by AND q.reviewed_by<>a.user_id
 AND (q.subject_user_id IS NULL OR q.subject_user_id=i.user_id) AND i.user_id=a.user_id AND i.revoked_at IS NULL AND i.accepted_at IS NOT NULL
 AND julianday(q.reviewed_at)<=julianday(i.accepted_at) AND julianday(i.accepted_at)=julianday(a.approved_at)
 AND json_extract(q.requested_changes_json,'$.position_code')=p.code AND ifnull(json_extract(q.requested_changes_json,'$.department'),'')=ifnull(a.department_id,''))`;
// Use a post-update trigger-like guard as a CHECK failure inside an atomic batch: insert
// only if this decision won, then deliberately violate NOT NULL on any stale approval.
// D1 batch rolls back on constraint failure. No silent approval without entitlement write.
const guardTable='mqa_workplace_approval_requests';
function approvalGuard(q){
 const activeHr=`EXISTS(SELECT 1 FROM mqa_hr_personnel p WHERE p.id=${guardTable}.personnel_id AND p.user_id=${guardTable}.subject_user_id AND p.status='active' AND p.current_classification IN ('E','LD'))`;
 const paidCurrent=`EXISTS(SELECT 1 FROM mqa_workplace_paid_approvals e WHERE e.id=${guardTable}.paid_approval_id AND e.user_id=${guardTable}.subject_user_id AND e.personnel_id=${guardTable}.personnel_id AND e.status='active' AND julianday(e.starts_at)<=julianday(${guardTable}.reviewed_at) AND (e.ends_at IS NULL OR julianday(e.ends_at)>julianday(${guardTable}.reviewed_at)))`;
 const linkCurrent=`EXISTS(SELECT 1 FROM mqa_microsoft_identities m JOIN mqa_microsoft_link_audit l ON l.id=${guardTable}.identity_proof_id AND l.user_id=m.user_id AND l.tenant_id=m.tenant_id AND l.object_id=m.object_id AND l.approved_by=m.linked_by AND l.action='approved' WHERE m.user_id=${guardTable}.subject_user_id AND m.tenant_id=${guardTable}.tenant_id AND m.object_id=${guardTable}.object_id AND m.linked_by<>m.user_id)`;
 if(q.kind==='paid_confirm')return `${activeHr} AND ${roleGuard} AND NOT EXISTS(SELECT 1 FROM mqa_workplace_paid_approvals e WHERE (e.user_id=${guardTable}.subject_user_id OR e.personnel_id=${guardTable}.personnel_id) AND (e.status<>'revoked' OR e.id<>ifnull(${guardTable}.target_approval_id,'')))`;
 if(q.kind==='scope_confirm')return `${activeHr} AND ${roleGuard} AND ${paidCurrent} AND ${linkCurrent} AND NOT EXISTS(SELECT 1 FROM mqa_workplace_scope_approvals s WHERE s.user_id=${guardTable}.subject_user_id AND s.assignment_id=${guardTable}.assignment_id AND s.resource_id=${guardTable}.resource_id AND s.tenant_id=${guardTable}.tenant_id AND s.object_id=${guardTable}.object_id AND (s.status<>'revoked' OR s.id<>ifnull(${guardTable}.target_approval_id,'')))`;
 return `EXISTS(SELECT 1 FROM ${existingTarget[q.kind]} t WHERE t.id=${guardTable}.target_approval_id AND t.user_id=${guardTable}.subject_user_id AND t.status='active')`;
}
function mutations(db,q,decisionId){
 const from=` FROM ${guardTable} WHERE id=? AND decision_id=? AND status='approved'`;
 const check=approvalGuard(q);
 // NULL would violate subject_user_id NOT NULL and roll back the entire batch when stale.
 const verify=bind(db,`UPDATE ${guardTable} SET subject_user_id=CASE WHEN (${check}) THEN subject_user_id ELSE NULL END WHERE id=? AND decision_id=? AND status='approved'`,q.id,decisionId);
 const args=[q.id,decisionId], statements=[verify];
 if(q.kind==='paid_confirm'){
  statements.push(bind(db,`INSERT INTO mqa_workplace_paid_approvals(id,user_id,personnel_id,status,pay_class,requested_by,approved_by,approved_at,starts_at,ends_at)
 SELECT id,subject_user_id,personnel_id,'active','paid',requested_by,reviewed_by,reviewed_at,reviewed_at,NULL${from}
 ON CONFLICT(user_id) DO UPDATE SET id=excluded.id,personnel_id=excluded.personnel_id,status='active',requested_by=excluded.requested_by,approved_by=excluded.approved_by,approved_at=excluded.approved_at,starts_at=excluded.starts_at,ends_at=NULL`,...args));
 }else if(q.kind==='scope_confirm'){
  statements.push(bind(db,`INSERT INTO mqa_workplace_scope_approvals(id,user_id,assignment_id,tenant_id,object_id,resource_id,status,minimum_permission,requested_by,approved_by,approved_at,starts_at,ends_at)
 SELECT id,subject_user_id,assignment_id,tenant_id,object_id,resource_id,'active','read',requested_by,reviewed_by,reviewed_at,reviewed_at,NULL${from}
 ON CONFLICT(user_id,assignment_id,resource_id,tenant_id,object_id) DO UPDATE SET id=excluded.id,status='active',requested_by=excluded.requested_by,approved_by=excluded.approved_by,approved_at=excluded.approved_at,starts_at=excluded.starts_at,ends_at=NULL`,...args));
 }else{
  statements.push(bind(db,`UPDATE ${existingTarget[q.kind]} SET status='revoked' WHERE id=(SELECT target_approval_id${from}) AND user_id=? AND status='active'`,...args,q.subject_user_id));
  // A future reapproval of paid employment must not resurrect previously approved scopes.
  if(q.kind==='paid_revoke')statements.push(bind(db,`UPDATE mqa_workplace_scope_approvals SET status='revoked' WHERE user_id=(SELECT subject_user_id${from}) AND status='active'`,...args));
 }
 return statements;
}
export async function handleWorkplaceApprovalAdmin(request,services,clock=Date.now){
 const url=new URL(request.url),path=url.pathname,method=request.method;
 if(![BASE,BASE+'/employee',BASE+'/home-review',BASE+'/requests',BASE+'/decision'].includes(path))return null;
 if(path===BASE+'/employee'?url.searchParams.size!==1||!url.searchParams.has('user_id'):url.search)return fail(400,'Unexpected query parameters');
 if(([BASE,BASE+'/employee',BASE+'/home-review'].includes(path)&&method!=='GET')||(![BASE,BASE+'/employee',BASE+'/home-review'].includes(path)&&method!=='POST'))return fail(405,'Method not allowed');
 try{
  const actor=await actorAuthority(services,request);
  if(!actor)return fail(401,'Sign-in required');
  if(!actor.viewer)return fail(403,'Management access required');
  const db=services.env.DB;
  if(path===BASE)return success(await readAdmin(db,actor));
  if(path===BASE+'/home-review'){
   if(!actor.executive)return fail(403,'Executive authorization required');
   const now=clock(),at=new Date(now).toISOString();
   // Verify the existing session and current server-side authority before reading.
   const current=await one(db,`SELECT 1 AS allowed FROM auth_sessions_v2 ss JOIN users u ON u.id=ss.user_id
    WHERE ss.id=? AND ss.user_id=? AND ss.revoked_at IS NULL AND julianday(ss.expires_at)>julianday(?)
    AND lower(u.status)='active' AND u.email_verified=1 AND ${executiveSql('ss.user_id','?')}`,actor.session_id,actor.id,at,at);
   if(!current)return fail(403,'Executive authorization changed');
   return success({home_review:await readHomeReview(db,now)});
  }
  if(path===BASE+'/employee')return await employeeDetail(db,actor,url.searchParams.get('user_id'),clock());
  if(!actor.executive)return fail(403,'Executive approval authority required');
  if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))return fail(400,'JSON required');
  const raw=await request.text();if(raw.length>4000)return fail(400,'Request too large');
  let d;try{d=JSON.parse(raw)}catch{return fail(400,'Invalid JSON')}
  if(!d||typeof d!=='object'||Array.isArray(d))return fail(400,'Invalid request');
  const now=clock(),at=new Date(now).toISOString();
  const freshActor=async()=>{const a=await actorAuthority(services,request);return a?.executive&&a.id===actor.id&&a.session_id===actor.session_id};
  if(path===BASE+'/requests'){
   if(Object.keys(d).some(k=>!requestFields.includes(k))||!KINDS.includes(d.kind)||!id(d.subject_user_id)||d.subject_user_id===actor.id||d.confirmed!==true||clean(d.reason).length<12||clean(d.reason).length>500)return fail(400,'Choose an eligible employee, confirm the action, and enter a business reason (12–500 characters). Self-requests are not allowed.');
   if(d.kind.endsWith('_confirm')&&!id(d.assignment_id)||d.kind==='scope_confirm'&&!id(d.resource_id)||d.kind.endsWith('_revoke')&&!id(d.target_approval_id))return fail(400,'Select an eligible assignment or managed approval.');
   const snap=await snapshot(db,services.env.MS_TENANT_ID,d,now);
   if(!await freshActor())return fail(403,'Executive authorization changed');
   const rid=crypto.randomUUID();
   try{await db.batch([
    bind(db,`INSERT INTO ${guardTable}(id,subject_user_id,kind,${columns.join(',')},reason,requested_by,requested_at) VALUES(${Array(6+columns.length).fill('?').join(',')})`,rid,d.subject_user_id,d.kind,...columns.map(k=>snap[k]??null),clean(d.reason),actor.id,at),
    audit(db,actor.id,d.subject_user_id,'workplace_request_created',rid,d.kind)]);
   }catch{return fail(409,'Request could not be recorded; refresh and check for an existing pending request.')}
   return success({request_id:rid,status:'pending'},201);
  }
  if(Object.keys(d).some(k=>!['request_id','decision','confirmed'].includes(k))||!id(d.request_id)||!['approved','rejected'].includes(d.decision)||d.confirmed!==true)return fail(400,'Confirm a valid review decision.');
  const q=await one(db,'SELECT * FROM '+guardTable+' WHERE id=?',d.request_id);
  if(!q||q.status!=='pending')return fail(409,'Request is no longer pending');
  if(q.requested_by===actor.id||q.subject_user_id===actor.id)return fail(403,'A different independent executive must review.');
  if(d.decision==='approved'){
   const requester=await one(db,'SELECT id FROM users WHERE id=? AND '+active,q.requested_by);
   if(!requester)invalid('The requester is no longer active.');
   const snap=await snapshot(db,services.env.MS_TENANT_ID,q,now);
   if(columns.some(k=>(snap[k]??null)!==(q[k]??null)))invalid('The requested role, identity or managed approval changed; reject and submit a new request.');
  }
  if(!await freshActor())return fail(403,'Executive authorization changed');
  const decisionId=crypto.randomUUID();
  const authorityGuard=`EXISTS(SELECT 1 FROM auth_sessions_v2 ss JOIN users u ON u.id=ss.user_id WHERE ss.id=? AND ss.user_id=? AND ss.revoked_at IS NULL AND julianday(ss.expires_at)>julianday(?) AND lower(u.status)='active' AND u.email_verified=1 AND ${executiveSql('ss.user_id','?')})`;
  const requesterGuard=d.decision==='approved'?` AND EXISTS(SELECT 1 FROM users r WHERE r.id=${guardTable}.requested_by AND lower(r.status)='active' AND r.email_verified=1 AND ${executiveSql('r.id','?')})`:'';
  const batch=[bind(db,`UPDATE ${guardTable} SET status=?,reviewed_by=?,reviewed_at=?,decision_id=? WHERE id=? AND status='pending' AND requested_by<>? AND subject_user_id<>? AND ${authorityGuard}${requesterGuard}`,d.decision,actor.id,at,decisionId,q.id,actor.id,actor.id,actor.session_id,actor.id,at,at,at,...(d.decision==='approved'?[at,at]:[]))];
  if(d.decision==='approved')batch.push(...mutations(db,q,decisionId));
  batch.push(audit(db,actor.id,q.subject_user_id,'workplace_request_'+d.decision,q.id,q.kind,decisionId));
  try{const results=await db.batch(batch);if(results[0]?.meta?.changes!==1)return fail(409,'Request already reviewed or authorization changed');}
  catch{return fail(409,'Approval was not applied. Refresh and verify the current employee, role and identity records.')}
  return success({request_id:q.id,status:d.decision});
 }catch(e){return e.status===409?fail(409,e.message):fail(503,'Workplace approvals unavailable');}
}
