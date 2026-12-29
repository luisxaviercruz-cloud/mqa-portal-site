// MQA+ department workspace approval records only. Default off; no native permission writes.
// Uses the existing Worker's token hash and CORS helpers; no new auth/session writes.
// Independent department policy; HR, Executive and independent coalition sites are excluded.
const mqaWorkplaceScopeApproval=(()=>{
 const BASE='/access-api/workplace-admin/scope';
 const FLAGS=['MQA_WORKPLACE_STAGE_ENABLED','MQA_WORKPLACE_NATIVE_READ_ENABLED','MQA_WORKPLACE_HOME_PILOT_WRITE_ENABLED'];
 const enabled=env=>env.MQA_WORKPLACE_SCOPE_APPROVAL_ENABLED==='true'&&env.MQA_WORKPLACE_PAID_APPROVAL_ENABLED==='true'&&FLAGS.every(k=>env[k]==null||env[k]===''||env[k]==='false');
 const all=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results||[];
 const one=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
 const bind=(db,sql,...args)=>db.prepare(sql).bind(...args);
 const id=x=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=160;
 const home="EXISTS(SELECT 1 FROM mqa_workplace_resources WHERE resource_id='sharepoint_home' AND url='https://mcultural.sharepoint.com/' AND access_policy='approved_paid_employee' AND permission='read' AND enabled=0)";
 const exec=(u,t)=>`(EXISTS(SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id WHERE ur.user_id=${u} AND lower(replace(replace(r.name,' ','_'),'-','_')) IN ('ceo','coo')) OR EXISTS(SELECT 1 FROM mqa_access_assignments aa JOIN mqa_access_positions pp ON pp.id=aa.position_id WHERE aa.user_id=${u} AND aa.status='active' AND pp.active=1 AND pp.code IN ('founder_ceo','cofounder_coo') AND (aa.starts_at IS NULL OR julianday(aa.starts_at)<=julianday(${t})) AND (aa.ends_at IS NULL OR julianday(aa.ends_at)>julianday(${t}))))`;
 const sessionSql=`SELECT s.id session_id,s.user_id FROM auth_sessions_v2 s JOIN users u ON u.id=s.user_id
 WHERE s.token_hash=? AND s.revoked_at IS NULL AND julianday(s.expires_at)>julianday('now') AND lower(u.status)='active' AND u.email_verified=1`;
 const execSql=sessionSql+` AND ${exec('s.user_id',"'now'")}`;
 const authGuard=`EXISTS(${execSql} AND s.id=? AND s.user_id=?)`;
 const same=(a,b)=>!!a&&!!b&&a.session_id===b.session_id&&a.user_id===b.user_id;
 async function authority(db,hash){
  const a=await one(db,sessionSql+' LIMIT 1',hash);if(!a)return {status:401};
  const b=await one(db,execSql+' AND s.id=? AND s.user_id=? LIMIT 1',hash,a.session_id,a.user_id);
  return same(a,b)?{status:200,...a}:{status:403};
 }
 // This matches the independently reviewed, accepted invitation AND its exact assignment.
 // One unique proof only; unknown legacy assignments require separate review.
 const roleRows=`SELECT a.id assignment_id,a.user_id,p.code position_code,a.department_id,
   q.id role_proof_id,h.id personnel_id
 FROM mqa_access_assignments a JOIN users u ON u.id=a.user_id
 JOIN users r ON r.id=a.approved_by
 JOIN mqa_hr_personnel h ON h.user_id=a.user_id
 JOIN mqa_access_positions p ON p.id=a.position_id
 JOIN mqa_access_requests q ON q.action='invite' AND q.status='approved' AND q.reviewed_by=a.approved_by AND q.requested_by=a.created_by
 JOIN mqa_access_invitations i ON i.id=CASE WHEN json_valid(q.requested_changes_json) THEN json_extract(q.requested_changes_json,'$.invitation_id') END
 WHERE a.status='active' AND p.active=1 AND ((p.code='staff' AND p.category='staff') OR (p.code IN ('department_director','coordinator') AND p.category='department'))
 AND lower(u.status)='active' AND u.email_verified=1 AND lower(r.status)='active' AND r.email_verified=1
 AND h.status='active' AND h.current_classification IN ('E','LD')
 AND a.approved_by<>a.user_id AND a.approved_by<>a.created_by
 AND julianday(a.approved_at)<=julianday('now') AND julianday(coalesce(a.starts_at,a.approved_at))<=julianday('now')
 AND (a.ends_at IS NULL OR julianday(a.ends_at)>julianday('now'))
 AND (a.department_id IS NULL OR EXISTS(SELECT 1 FROM mqa_departments d WHERE d.id=a.department_id AND d.active=1))
 AND q.reviewed_by<>q.requested_by AND q.reviewed_by<>a.user_id AND (q.subject_user_id IS NULL OR q.subject_user_id=a.user_id)
 AND i.user_id=a.user_id AND i.revoked_at IS NULL AND julianday(q.reviewed_at)<=julianday(i.accepted_at)
 AND julianday(i.accepted_at)=julianday(a.approved_at)
 AND CASE WHEN json_valid(q.requested_changes_json) THEN json_extract(q.requested_changes_json,'$.position_code') END=p.code
 AND ifnull(CASE WHEN json_valid(q.requested_changes_json) THEN json_extract(q.requested_changes_json,'$.department') END,'')=ifnull(a.department_id,'')
 AND (SELECT count(*) FROM mqa_access_audit l WHERE l.subject_user_id=a.user_id AND l.actor_user_id=a.user_id AND l.action='invitation_accepted' AND CASE WHEN json_valid(l.details_json) THEN json_extract(l.details_json,'$.invitation_id') END=i.id)=1`;
 const uniqueRoles=`WITH proofs AS (${roleRows}), unique_proofs AS (SELECT assignment_id FROM proofs GROUP BY assignment_id HAVING count(*)=1) SELECT p.* FROM proofs p JOIN unique_proofs v ON v.assignment_id=p.assignment_id`;
 // Proposed initial catalog, keyed to verified production department IDs.
 // Deployment requires executive approval of this *exact* map. No caller-provided URLs or site IDs.
 const catalog=Object.freeze({
  wellness:{department:'community_programs',label:'Wellness & Fitness'},
  sponsorship:{department:'events_development',label:'Sponsorship'},
  'latin-pride':{department:'events_development',label:'Latin Pride Project'},
  volunteers:{department:'volunteer_services_engagement',label:'Volunteers Journey Hub'},
  'volunteer-support':{department:'volunteer_services_engagement',label:'Volunteer Support'}
 });
 const ids=Object.keys(catalog), allowed=ids.map(k=>"'"+k+"'").join(',');
 const guid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x)&&x!=='00000000-0000-0000-0000-000000000000';
 const tenant=env=>guid(env.MQA_WORKPLACE_SPO_TENANT_ID)&&guid(env.MS_TENANT_ID)&&env.MQA_WORKPLACE_SPO_TENANT_ID.toLowerCase()===env.MS_TENANT_ID.toLowerCase()?env.MS_TENANT_ID.toLowerCase():null;
 const qtable='mqa_workplace_approval_requests',scope='mqa_workplace_scope_approvals',paid='mqa_workplace_paid_approvals';
 const kinds="kind IN ('scope_confirm','scope_revoke')";
 const resourceMap=(resource,dep)=>'('+ids.map(k=>`(${resource}='${k}' AND ${dep}='${catalog[k].department}')`).join(' OR ')+')';
 // Paid status is not just a row: exact approved request with matching actor, HR identity,
 // current window, and one corresponding decision audit. Never infer it from job title.
 const paidRows=`SELECT e.id paid_approval_id,e.user_id,e.personnel_id FROM ${paid} e
  JOIN mqa_hr_personnel h ON h.id=e.personnel_id AND h.user_id=e.user_id
  JOIN users u ON u.id=e.user_id JOIN users v ON v.id=e.approved_by
  JOIN ${qtable} q ON q.id=e.id AND q.subject_user_id=e.user_id AND q.personnel_id=e.personnel_id
   AND q.kind='paid_confirm' AND q.status='approved' AND q.requested_by=e.requested_by AND q.reviewed_by=e.approved_by
   AND julianday(q.reviewed_at)=julianday(e.approved_at) AND q.decision_id IS NOT NULL
  WHERE e.status='active' AND e.pay_class='paid' AND e.approved_by<>e.user_id AND e.requested_by<>e.user_id AND e.approved_by<>e.requested_by
   AND h.status='active' AND h.current_classification IN ('E','LD') AND lower(u.status)='active' AND u.email_verified=1 AND lower(v.status)='active' AND v.email_verified=1
   AND julianday(e.approved_at)<=julianday('now') AND julianday(e.starts_at)<=julianday('now') AND (e.ends_at IS NULL OR julianday(e.ends_at)>julianday('now'))
   AND (SELECT count(*) FROM mqa_access_audit l WHERE l.action='workplace_request_approved' AND l.actor_user_id=e.approved_by AND l.subject_user_id=e.user_id
    AND CASE WHEN json_valid(l.details_json) THEN json_extract(l.details_json,'$.request_id') END=q.id
    AND CASE WHEN json_valid(l.details_json) THEN json_extract(l.details_json,'$.kind') END='paid_confirm')=1
   AND NOT EXISTS(SELECT 1 FROM ${qtable} rev WHERE rev.subject_user_id=e.user_id AND rev.kind='paid_revoke' AND rev.status='pending')`;
 // The identity link is exact tenant/object and independently approved; one unique audit
 // is evidence. The endpoint never returns either identifier or an identity audit ID.
 const identityRows=`SELECT m.user_id,m.tenant_id,m.object_id,a.id identity_proof_id
  FROM mqa_microsoft_identities m JOIN users u ON u.id=m.user_id JOIN users v ON v.id=m.linked_by
  JOIN mqa_microsoft_link_audit a ON a.user_id=m.user_id AND a.tenant_id=m.tenant_id AND a.object_id=m.object_id AND a.approved_by=m.linked_by AND a.action='approved'
  WHERE m.linked_by<>m.user_id AND lower(u.status)='active' AND u.email_verified=1 AND lower(v.status)='active' AND v.email_verified=1
  AND length(m.tenant_id)=36 AND length(m.object_id)=36 AND julianday(m.linked_at)<=julianday('now') AND julianday(a.created_at)<=julianday('now') AND julianday(a.created_at)>=julianday(m.linked_at)
  AND (SELECT count(*) FROM mqa_microsoft_link_audit b WHERE b.user_id=m.user_id AND b.tenant_id=m.tenant_id AND b.object_id=m.object_id AND b.approved_by=m.linked_by AND b.action='approved')=1`;
 const rowFor=(db,user,assignment,tid)=>all(db,`SELECT rr.*,e.paid_approval_id,m.tenant_id,m.object_id,m.identity_proof_id
  FROM (${uniqueRoles}) rr JOIN (${paidRows}) e ON e.user_id=rr.user_id AND e.personnel_id=rr.personnel_id
  JOIN (${identityRows}) m ON m.user_id=rr.user_id WHERE rr.user_id=? AND rr.assignment_id=? AND lower(m.tenant_id)=? LIMIT 2`,user,assignment,tid);
 const columns=['personnel_id','assignment_id','resource_id','tenant_id','object_id','target_approval_id','paid_approval_id','position_code','department_id','role_proof_id','identity_proof_id'];
 async function snapshot(db,d,tid){
  if(d.kind==='scope_revoke'){
   const old=await one(db,`SELECT id target_approval_id,assignment_id,resource_id,tenant_id,object_id FROM ${scope} WHERE id=? AND user_id=? AND status='active' AND resource_id IN (${allowed})`,d.target_approval_id,d.subject_user_id);
   return old&&lowerTenant(old.tenant_id,tid)&&guid(old.object_id)?old:null;
  }
  if(!Object.hasOwn(catalog,d.resource_id))return null;
  const rows=await rowFor(db,d.subject_user_id,d.assignment_id,tid);
  if(rows.length!==1)return null;
  const r=rows[0];if(!lowerTenant(r.tenant_id,tid)||!guid(r.object_id)||catalog[d.resource_id].department!==r.department_id)return null;
  const prior=await all(db,`SELECT id,status FROM ${scope} WHERE user_id=? AND assignment_id=? AND resource_id=? AND tenant_id=? AND object_id=? LIMIT 2`,d.subject_user_id,d.assignment_id,d.resource_id,r.tenant_id,r.object_id);
  if(prior.length>1||prior[0]&&prior[0].status!=='revoked')return null;
  return {...r,resource_id:d.resource_id,target_approval_id:prior[0]?.id??null};
 }
 const lowerTenant=(v,tid)=>guid(v)&&v.toLowerCase()===tid;
 // Transactional assertions repeat the complete eligibility test, including policy matching,
 // before recording either the request or an approved decision. No check-only race window.
 const guard=`CASE WHEN ${qtable}.kind='scope_confirm' THEN
  ${resourceMap(qtable+'.resource_id',qtable+'.department_id')}
  AND EXISTS (SELECT 1 FROM (${uniqueRoles}) rr JOIN (${paidRows}) e ON e.user_id=rr.user_id AND e.personnel_id=rr.personnel_id
   JOIN (${identityRows}) m ON m.user_id=rr.user_id
   WHERE rr.user_id=${qtable}.subject_user_id AND rr.assignment_id=${qtable}.assignment_id AND rr.role_proof_id=${qtable}.role_proof_id
   AND rr.personnel_id=${qtable}.personnel_id AND rr.position_code=${qtable}.position_code AND rr.department_id=${qtable}.department_id
   AND e.paid_approval_id=${qtable}.paid_approval_id AND m.tenant_id=${qtable}.tenant_id AND m.object_id=${qtable}.object_id AND m.identity_proof_id=${qtable}.identity_proof_id)
  AND NOT EXISTS(SELECT 1 FROM ${scope} s WHERE s.user_id=${qtable}.subject_user_id AND s.assignment_id=${qtable}.assignment_id AND s.resource_id=${qtable}.resource_id AND s.tenant_id=${qtable}.tenant_id AND s.object_id=${qtable}.object_id
   AND (s.status<>'revoked' OR s.id<>ifnull(${qtable}.target_approval_id,'')))
  AND (${qtable}.target_approval_id IS NULL OR EXISTS(SELECT 1 FROM ${scope} s WHERE s.id=${qtable}.target_approval_id AND s.status='revoked' AND s.user_id=${qtable}.subject_user_id AND s.assignment_id=${qtable}.assignment_id AND s.resource_id=${qtable}.resource_id AND s.tenant_id=${qtable}.tenant_id AND s.object_id=${qtable}.object_id))
  WHEN ${qtable}.kind='scope_revoke' THEN EXISTS(SELECT 1 FROM ${scope} s WHERE s.id=${qtable}.target_approval_id AND s.user_id=${qtable}.subject_user_id AND s.assignment_id=${qtable}.assignment_id AND s.resource_id=${qtable}.resource_id AND s.resource_id IN (${allowed}) AND s.tenant_id=${qtable}.tenant_id AND s.object_id=${qtable}.object_id AND s.status='active')
  ELSE 0 END`;
 const verify=(db,rid,tid,condition,...params)=>bind(db,`UPDATE ${qtable} SET subject_user_id=CASE WHEN lower(tenant_id)=? AND (${guard}) THEN subject_user_id ELSE NULL END WHERE id=? AND ${condition}`,tid,rid,...params);
 const audit=(db,actor,action,rid,condition,...params)=>bind(db,`INSERT INTO mqa_access_audit(id,actor_user_id,subject_user_id,action,details_json) SELECT ?,?,subject_user_id,?,json_object('request_id',id,'kind',kind,'resource_id',resource_id,'native_provisioning','not_connected') FROM ${qtable} WHERE id=? AND ${condition}`,crypto.randomUUID(),actor,action,rid,...params);
 const peopleSql=`SELECT u.id,u.first_name,u.last_name FROM users u WHERE (
  EXISTS(SELECT 1 FROM ${paid} e WHERE e.user_id=u.id AND e.status='active')
  OR EXISTS(SELECT 1 FROM ${scope} s WHERE s.user_id=u.id AND s.status='active' AND s.resource_id IN (${allowed})))`;
 return async(request,env)=>{
  const url=new URL(request.url),path=url.pathname,method=request.method;
  const resp=(status,data)=>{const headers=new Headers(corsHeaders(request));headers.set('Cache-Control','private, no-store');headers.set('Vary','Origin, Authorization, Cookie');return new Response(JSON.stringify(data),{status,headers});};
  const fail=(status,error)=>resp(status,{ok:false,error});
  const ok=(data,status=200)=>resp(status,{ok:true,mode:'department_scope_records_only',native_provisioning:'not_connected',automatic_writes_enabled:false,...data});
  if(!enabled(env))return fail(404,'Department approval service unavailable');
  const routes=[BASE,BASE+'/employee',BASE+'/requests',BASE+'/decision'];
  if(!routes.includes(path))return fail(404,'Department approval service unavailable');
  if(path===BASE+'/employee'?(url.searchParams.size!==1||!url.searchParams.has('user_id')):!!url.search)return fail(400,'Unexpected query parameters');
  const reading=path===BASE||path===BASE+'/employee';
  if(method!==(reading?'GET':'POST'))return fail(405,'Method not allowed');
  try{
   const db=env.DB,raw=getBearerToken(request);
   if(!raw||raw.length>4096)return fail(401,'Sign-in required');
   const hash=await sha256(raw),actor=await authority(db,hash);
   if(actor.status!==200)return fail(actor.status,actor.status===401?'Sign-in required':'Executive authorization required');
   const tid=tenant(env);if(!tid)return fail(409,'Organization tenant identity could not be verified');
   const params=[hash,actor.session_id,actor.user_id];
   const current=async()=>enabled(env)&&tenant(env)===tid&&same(actor,await authority(db,hash))&&!!await one(db,'SELECT 1 allowed WHERE '+home);
   if(!await current())return fail(409,'Authorization or disabled Home Site registration could not be verified');
   if(path===BASE){
    const people=await all(db,peopleSql+' AND u.id<>? ORDER BY u.last_name,u.first_name LIMIT 301',actor.user_id);
    const requests=await all(db,`SELECT q.id,q.kind,q.subject_user_id,q.status,q.requested_at,q.requested_by,q.reviewed_at,q.position_code,q.department_id,q.resource_id,q.reason,u.first_name,u.last_name FROM ${qtable} q JOIN users u ON u.id=q.subject_user_id WHERE q.${kinds} AND q.resource_id IN (${allowed}) ORDER BY (q.status='pending') DESC,q.requested_at DESC LIMIT 151`);
    if(!await current())return fail(403,'Executive authorization changed');
    return ok({current_user_id:actor.user_id,catalog:ids.map(resource_id=>({resource_id,...catalog[resource_id]})),people:people.slice(0,300),requests:requests.slice(0,150),people_truncated:people.length>300,requests_truncated:requests.length>150});
   }
   if(path===BASE+'/employee'){
    const user=url.searchParams.get('user_id');if(!id(user)||user===actor.user_id)return fail(403,'Choose a different employee');
    const p=await one(db,peopleSql+' AND u.id=?',user);if(!p)return fail(404,'Employee record not available for department approval');
    const pr=await all(db,`SELECT paid_approval_id FROM (${paidRows}) WHERE user_id=? LIMIT 2`,user);
    const ir=await all(db,`SELECT tenant_id,object_id FROM (${identityRows}) WHERE user_id=? AND lower(tenant_id)=? LIMIT 2`,user,tid);
    const paid_verified=pr.length===1,identity_verified=ir.length===1&&lowerTenant(ir[0].tenant_id,tid)&&guid(ir[0].object_id);
    const roleList=paid_verified&&identity_verified?await all(db,uniqueRoles+' WHERE p.user_id=? ORDER BY p.position_code,p.department_id LIMIT 101',user):[];
    const existing=await all(db,`SELECT id,assignment_id,resource_id FROM ${scope} WHERE user_id=? AND status='active' AND resource_id IN (${allowed}) AND lower(tenant_id)=? ORDER BY resource_id,id LIMIT 101`,user,tid);
    const pending=await one(db,`SELECT 1 found FROM ${qtable} WHERE subject_user_id=? AND ${kinds} AND status='pending' AND resource_id IN (${allowed}) LIMIT 1`,user);
    if(!await current())return fail(403,'Executive authorization changed');
    const truncated=roleList.length>100||existing.length>100;
    // Show only exact eligible, as-yet-unapproved workspace choices. Existing approval IDs
    // are needed for revocation; identity identifiers are never sent.
    const assignments=truncated?[]:roleList.map(({assignment_id,position_code,department_id})=>({assignment_id,position_code,department_id,resources:ids.filter(k=>catalog[k].department===department_id&&!existing.some(s=>s.assignment_id===assignment_id&&s.resource_id===k))})).filter(a=>a.resources.length);
    return ok({employee:{...p,paid_verified,identity_verified,assignments,scopes:truncated?[]:existing,pending:!!pending,truncated}});
   }
   if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))return fail(400,'JSON required');
   const body=await request.text();if(body.length>4000)return fail(400,'Request too large');
   let d;try{d=JSON.parse(body)}catch{return fail(400,'Invalid JSON')}
   if(!d||typeof d!=='object'||Array.isArray(d)||d.confirmed!==true)return fail(400,'Explicit confirmation required');
   if(path===BASE+'/requests'){
    const fields=['subject_user_id','kind','assignment_id','resource_id','target_approval_id','reason','confirmed'];
    const confirm=d.kind==='scope_confirm',revoke=d.kind==='scope_revoke',reason=typeof d.reason==='string'?d.reason.trim():'';
    if(Object.keys(d).some(k=>!fields.includes(k))||(!confirm&&!revoke)||!id(d.subject_user_id)||d.subject_user_id===actor.user_id||reason.length<12||reason.length>500||
     (confirm&&(!id(d.assignment_id)||!Object.hasOwn(catalog,d.resource_id)||d.target_approval_id!=null))||
     (revoke&&(!id(d.target_approval_id)||d.assignment_id!=null||d.resource_id!=null)))return fail(400,'Choose an exact eligible department workspace or existing approval and enter a business reason. Self-requests are not allowed.');
    const snap=await snapshot(db,d,tid);if(!snap)return fail(409,'Current role, paid approval, identity or workspace eligibility could not be verified');
    if(!await current())return fail(403,'Executive authorization changed');
    const rid=crypto.randomUUID(),at=new Date().toISOString();
    const batch=[bind(db,`INSERT INTO ${qtable}(id,subject_user_id,kind,${columns.join(',')},reason,requested_by,requested_at)
     SELECT ${Array(6+columns.length).fill('?').join(',')} WHERE ${authGuard} AND ${home} AND NOT EXISTS(SELECT 1 FROM ${qtable} WHERE subject_user_id=? AND ${kinds} AND status='pending' AND resource_id IN (${allowed}))`,
     rid,d.subject_user_id,d.kind,...columns.map(k=>snap[k]??null),reason,actor.user_id,at,...params,d.subject_user_id),
     verify(db,rid,tid,"status='pending'"),audit(db,actor.user_id,'workplace_request_created',rid,"status='pending'")];
    try{const r=await db.batch(batch);if(r[0]?.meta?.changes!==1)return fail(409,'A pending workspace request exists or authorization changed')}catch{return fail(409,'Request not recorded; refresh current records')}
    return ok({request_id:rid,status:'pending'},201);
   }
   if(Object.keys(d).some(k=>!['request_id','decision','confirmed'].includes(k))||!id(d.request_id)||!['approved','rejected'].includes(d.decision))return fail(400,'Confirm an exact department approval decision');
   const q=await one(db,`SELECT * FROM ${qtable} WHERE id=? AND ${kinds} AND status='pending' AND resource_id IN (${allowed})`,d.request_id);
   if(!q)return fail(409,'Department approval request is no longer pending');
   if(q.requested_by===actor.user_id||q.subject_user_id===actor.user_id)return fail(403,'A different independent executive must review');
   if(d.decision==='approved'){
    const snap=await snapshot(db,q,tid);if(!snap||columns.some(k=>(q[k]??null)!==(snap[k]??null)))return fail(409,'Eligibility or recorded workspace changed; reject and submit a new request');
   }
   if(!await current())return fail(403,'Executive authorization changed');
   const decisionId=crypto.randomUUID(),at=new Date().toISOString();
   const requester=d.decision==='approved'?` AND EXISTS(SELECT 1 FROM users u WHERE u.id=${qtable}.requested_by AND lower(u.status)='active' AND u.email_verified=1 AND ${exec('u.id',"'now'")})`:'';
   const batch=[bind(db,`UPDATE ${qtable} SET status=?,reviewed_by=?,reviewed_at=?,decision_id=? WHERE id=? AND ${kinds} AND resource_id IN (${allowed}) AND status='pending' AND requested_by<>? AND subject_user_id<>? AND julianday(requested_at)<=julianday(?) AND ${authGuard} AND ${home}${requester}`,
    d.decision,actor.user_id,at,decisionId,q.id,actor.user_id,actor.user_id,at,...params)];
   const won="decision_id=? AND status='approved'";
   if(d.decision==='approved'){
    batch.push(verify(db,q.id,tid,won,decisionId));
    if(q.kind==='scope_confirm')batch.push(bind(db,`INSERT INTO ${scope}(id,user_id,assignment_id,tenant_id,object_id,resource_id,status,minimum_permission,requested_by,approved_by,approved_at,starts_at,ends_at)
      SELECT id,subject_user_id,assignment_id,tenant_id,object_id,resource_id,'active','read',requested_by,reviewed_by,reviewed_at,reviewed_at,NULL FROM ${qtable} WHERE id=? AND ${won}
      ON CONFLICT(user_id,assignment_id,resource_id,tenant_id,object_id) DO UPDATE SET id=excluded.id,status='active',minimum_permission='read',requested_by=excluded.requested_by,approved_by=excluded.approved_by,approved_at=excluded.approved_at,starts_at=excluded.starts_at,ends_at=NULL`,q.id,decisionId));
    else batch.push(bind(db,`UPDATE ${scope} SET status='revoked' WHERE id=(SELECT target_approval_id FROM ${qtable} WHERE id=? AND ${won}) AND user_id=? AND status='active'`,q.id,decisionId,q.subject_user_id));
   }
   batch.push(audit(db,actor.user_id,'workplace_request_'+d.decision,q.id,'decision_id=? AND status=?',decisionId,d.decision));
   try{const r=await db.batch(batch);if(r[0]?.meta?.changes!==1)return fail(409,'Request already reviewed or authorization changed')}catch{return fail(409,'Decision not applied; refresh current records')}
   return ok({request_id:q.id,status:d.decision});
  }catch{return fail(503,'Department approval service unavailable')}
 };
})();
