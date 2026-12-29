// MQA+ paid employment approval only. Default off. Never grants Microsoft or SharePoint access.
// Uses the existing Worker's token hash and CORS helpers; no new auth/session writes.
// All writes confined to paid/managed approval and existing audit tables.
const mqaWorkplacePaidApproval=(()=>{
 const BASE='/access-api/workplace-admin/paid';
 const FLAGS=['MQA_WORKPLACE_STAGE_ENABLED','MQA_WORKPLACE_NATIVE_READ_ENABLED','MQA_WORKPLACE_HOME_PILOT_WRITE_ENABLED'];
 const enabled=env=>env.MQA_WORKPLACE_PAID_APPROVAL_ENABLED==='true'&&FLAGS.every(k=>env[k]==null||env[k]===''||env[k]==='false');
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
 WHERE a.status='active' AND p.active=1 AND p.category IN ('staff','department','executive')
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
 const qtable='mqa_workplace_approval_requests', paid='mqa_workplace_paid_approvals';
 const paidKinds="kind IN ('paid_confirm','paid_revoke')";
 const guard=`CASE WHEN ${qtable}.kind='paid_confirm' THEN
 EXISTS (SELECT 1 FROM (${uniqueRoles}) rr WHERE rr.user_id=${qtable}.subject_user_id AND rr.assignment_id=${qtable}.assignment_id AND rr.role_proof_id=${qtable}.role_proof_id AND rr.personnel_id=${qtable}.personnel_id AND rr.position_code=${qtable}.position_code AND ifnull(rr.department_id,'')=ifnull(${qtable}.department_id,''))
 AND NOT EXISTS(SELECT 1 FROM ${paid} e WHERE (e.user_id=${qtable}.subject_user_id OR e.personnel_id=${qtable}.personnel_id) AND (e.status<>'revoked' OR e.id<>ifnull(${qtable}.target_approval_id,'') OR e.user_id<>${qtable}.subject_user_id OR e.personnel_id<>${qtable}.personnel_id))
 AND (${qtable}.target_approval_id IS NULL OR EXISTS(SELECT 1 FROM ${paid} e WHERE e.id=${qtable}.target_approval_id AND e.status='revoked' AND e.user_id=${qtable}.subject_user_id AND e.personnel_id=${qtable}.personnel_id))
 WHEN ${qtable}.kind='paid_revoke' THEN EXISTS(SELECT 1 FROM ${paid} e WHERE e.id=${qtable}.target_approval_id AND e.user_id=${qtable}.subject_user_id AND e.personnel_id=${qtable}.personnel_id AND e.status='active')
 ELSE 0 END`;
 // Guard in the *same* atomic batch; a stale record throws a NOT NULL violation and rolls back.
 const verify=(db,rid,condition,...params)=>bind(db,`UPDATE ${qtable} SET subject_user_id=CASE WHEN (${guard}) THEN subject_user_id ELSE NULL END WHERE id=? AND ${condition}`,rid,...params);
 const audit=(db,actor,action,rid,condition,...params)=>bind(db,`INSERT INTO mqa_access_audit(id,actor_user_id,subject_user_id,action,details_json) SELECT ?,?,subject_user_id,?,json_object('request_id',id,'kind',kind,'native_provisioning','not_connected') FROM ${qtable} WHERE id=? AND ${condition}`,crypto.randomUUID(),actor,action,rid,...params);
 const snapshot=async(db,d)=>{
  if(d.kind==='paid_revoke'){
   const p=await one(db,`SELECT id target_approval_id,personnel_id FROM ${paid} WHERE id=? AND user_id=? AND status='active'`,d.target_approval_id,d.subject_user_id);
   return p?{...p,assignment_id:null,position_code:null,department_id:null,role_proof_id:null}:null;
  }
  const rows=await all(db,uniqueRoles+' WHERE p.user_id=? AND p.assignment_id=? LIMIT 2',d.subject_user_id,d.assignment_id);
  if(rows.length!==1)return null;
  const r=rows[0], prior=await all(db,`SELECT id,user_id,personnel_id,status FROM ${paid} WHERE user_id=? OR personnel_id=? LIMIT 2`,d.subject_user_id,r.personnel_id);
  if(prior.length>1||prior[0]&&(prior[0].status!=='revoked'||prior[0].user_id!==d.subject_user_id||prior[0].personnel_id!==r.personnel_id))return null;
  return {...r,target_approval_id:prior[0]?.id??null};
 };
 const columns=['personnel_id','assignment_id','position_code','department_id','role_proof_id','target_approval_id'];
 return async(request,env)=>{
  const url=new URL(request.url),path=url.pathname,method=request.method;
  const resp=(status,data)=>{const headers=new Headers(corsHeaders(request));headers.set('Cache-Control','private, no-store');headers.set('Vary','Origin, Authorization, Cookie');return new Response(JSON.stringify(data),{status,headers});};
  const fail=(status,error)=>resp(status,{ok:false,error});
  const ok=(data,status=200)=>resp(status,{ok:true,mode:'paid_approval_records_only',native_provisioning:'not_connected',automatic_writes_enabled:false,...data});
  if(!enabled(env))return fail(404,'Paid approval service unavailable');
  const routes=[BASE,BASE+'/employee',BASE+'/requests',BASE+'/decision'];
  if(!routes.includes(path))return fail(404,'Paid approval service unavailable');
  if(path===BASE+'/employee'?(url.searchParams.size!==1||!url.searchParams.has('user_id')):!!url.search)return fail(400,'Unexpected query parameters');
  const reading=path===BASE||path===BASE+'/employee';
  if(method!==(reading?'GET':'POST'))return fail(405,'Method not allowed');
  try{
   const db=env.DB,raw=getBearerToken(request);
   if(!raw||raw.length>4096)return fail(401,'Sign-in required');
   const hash=await sha256(raw), actor=await authority(db,hash);
   if(actor.status!==200)return fail(actor.status,actor.status===401?'Sign-in required':'Executive authorization required');
   const params=[hash,actor.session_id,actor.user_id];
   const current=async()=>enabled(env)&&same(actor,await authority(db,hash))&&!!(await one(db,'SELECT 1 allowed WHERE '+home));
   if(!await current())return fail(409,'Authorization or disabled Home Site registration could not be verified');
   if(path===BASE){
    const people=await all(db,`SELECT u.id,u.first_name,u.last_name FROM users u WHERE u.id<>? AND (
      EXISTS(SELECT 1 FROM mqa_hr_personnel h WHERE h.user_id=u.id AND h.status='active' AND h.current_classification IN ('E','LD') AND lower(u.status)='active' AND u.email_verified=1)
      OR EXISTS(SELECT 1 FROM ${paid} e WHERE e.user_id=u.id AND e.status='active')) ORDER BY u.last_name,u.first_name LIMIT 301`,actor.user_id);
    const requests=await all(db,`SELECT q.id,q.kind,q.subject_user_id,q.status,q.requested_at,q.requested_by,q.reviewed_at,q.position_code,q.department_id,q.reason,u.first_name,u.last_name
      FROM ${qtable} q JOIN users u ON u.id=q.subject_user_id WHERE q.${paidKinds} ORDER BY (q.status='pending') DESC,q.requested_at DESC LIMIT 151`);
    if(!await current())return fail(403,'Executive authorization changed');
    return ok({current_user_id:actor.user_id,people:people.slice(0,300),requests:requests.slice(0,150),people_truncated:people.length>300,requests_truncated:requests.length>150});
   }
   if(path===BASE+'/employee'){
    const user=url.searchParams.get('user_id');if(!id(user)||user===actor.user_id)return fail(403,'Choose a different employee');
    const p=await one(db,`SELECT u.id,u.first_name,u.last_name FROM users u WHERE u.id=? AND (
      EXISTS(SELECT 1 FROM mqa_hr_personnel h WHERE h.user_id=u.id AND h.status='active' AND h.current_classification IN ('E','LD') AND lower(u.status)='active' AND u.email_verified=1)
      OR EXISTS(SELECT 1 FROM ${paid} e WHERE e.user_id=u.id AND e.status='active'))`,user);
    if(!p)return fail(404,'Employee record not available for managed approval');
    const roles=await all(db,uniqueRoles+' WHERE p.user_id=? ORDER BY p.position_code,p.department_id LIMIT 101',user);
    const approved=await one(db,`SELECT id FROM ${paid} WHERE user_id=? AND status='active'`,user);
    const pending=await one(db,`SELECT 1 found FROM ${qtable} WHERE subject_user_id=? AND ${paidKinds} AND status='pending' LIMIT 1`,user);
    if(!await current())return fail(403,'Executive authorization changed');
    return ok({employee:{...p,assignments:roles.length>100?[]:roles.map(({assignment_id,position_code,department_id})=>({assignment_id,position_code,department_id})),paid:approved??null,pending:!!pending,role_list_ambiguous:roles.length>100}});
   }
   if(!request.headers.get('content-type')?.toLowerCase().startsWith('application/json'))return fail(400,'JSON required');
   const body=await request.text();if(body.length>4000)return fail(400,'Request too large');
   let d;try{d=JSON.parse(body)}catch{return fail(400,'Invalid JSON')}
   if(!d||typeof d!=='object'||Array.isArray(d)||d.confirmed!==true)return fail(400,'Explicit confirmation required');
   if(path===BASE+'/requests'){
    const fields=['subject_user_id','kind','assignment_id','target_approval_id','reason','confirmed'];
    const confirm=d.kind==='paid_confirm',revoke=d.kind==='paid_revoke',reason=typeof d.reason==='string'?d.reason.trim():'';
    if(Object.keys(d).some(k=>!fields.includes(k))||(!confirm&&!revoke)||!id(d.subject_user_id)||d.subject_user_id===actor.user_id||reason.length<12||reason.length>500||
      (confirm&&(!id(d.assignment_id)||d.target_approval_id!=null))||(revoke&&(!id(d.target_approval_id)||d.assignment_id!=null)))return fail(400,'Choose an exact employee and role or approval, and enter a brief business reason. Self-requests are not allowed.');
    const snap=await snapshot(db,d);if(!snap)return fail(409,'Current employee role or paid approval could not be verified');
    if(!await current())return fail(403,'Executive authorization changed');
    const rid=crypto.randomUUID(),at=new Date().toISOString();
    const batch=[bind(db,`INSERT INTO ${qtable}(id,subject_user_id,kind,${columns.join(',')},reason,requested_by,requested_at)
     SELECT ${Array(6+columns.length).fill('?').join(',')} WHERE ${authGuard} AND ${home} AND NOT EXISTS(SELECT 1 FROM ${qtable} WHERE subject_user_id=? AND ${paidKinds} AND status='pending')`,
     rid,d.subject_user_id,d.kind,...columns.map(k=>snap[k]??null),reason,actor.user_id,at,...params,d.subject_user_id),
     verify(db,rid,"status='pending'"),
     audit(db,actor.user_id,'workplace_request_created',rid,"status='pending'")];
    try{const r=await db.batch(batch);if(r[0]?.meta?.changes!==1)return fail(409,'A pending request exists or authorization changed')}catch{return fail(409,'Request not recorded; refresh current records')}
    return ok({request_id:rid,status:'pending'},201);
   }
   if(Object.keys(d).some(k=>!['request_id','decision','confirmed'].includes(k))||!id(d.request_id)||!['approved','rejected'].includes(d.decision))return fail(400,'Confirm an exact paid approval decision');
   const q=await one(db,`SELECT * FROM ${qtable} WHERE id=? AND ${paidKinds} AND status='pending'`,d.request_id);
   if(!q)return fail(409,'Paid approval request is no longer pending');
   if(q.requested_by===actor.user_id||q.subject_user_id===actor.user_id)return fail(403,'A different independent executive must review');
   if(d.decision==='approved'){
    const snap=await snapshot(db,q);if(!snap||columns.some(k=>(q[k]??null)!==(snap[k]??null)))return fail(409,'Role, HR or paid approval changed; reject and submit a new request');
   }
   if(!await current())return fail(403,'Executive authorization changed');
   const decisionId=crypto.randomUUID(),at=new Date().toISOString();
   const requester=d.decision==='approved'?` AND EXISTS(SELECT 1 FROM users u WHERE u.id=${qtable}.requested_by AND lower(u.status)='active' AND u.email_verified=1 AND ${exec('u.id',"'now'")})`:'';
   const batch=[bind(db,`UPDATE ${qtable} SET status=?,reviewed_by=?,reviewed_at=?,decision_id=? WHERE id=? AND ${paidKinds} AND status='pending' AND requested_by<>? AND subject_user_id<>? AND julianday(requested_at)<=julianday(?) AND ${authGuard} AND ${home}${requester}`,
     d.decision,actor.user_id,at,decisionId,q.id,actor.user_id,actor.user_id,at,...params)];
   const won="decision_id=? AND status='approved'";
   if(d.decision==='approved'){
    batch.push(verify(db,q.id,won,decisionId));
    if(q.kind==='paid_confirm')batch.push(bind(db,`INSERT INTO ${paid}(id,user_id,personnel_id,status,pay_class,requested_by,approved_by,approved_at,starts_at,ends_at)
      SELECT id,subject_user_id,personnel_id,'active','paid',requested_by,reviewed_by,reviewed_at,reviewed_at,NULL FROM ${qtable} WHERE id=? AND ${won}
      ON CONFLICT(user_id) DO UPDATE SET id=excluded.id,status='active',personnel_id=excluded.personnel_id,requested_by=excluded.requested_by,approved_by=excluded.approved_by,approved_at=excluded.approved_at,starts_at=excluded.starts_at,ends_at=NULL`,q.id,decisionId));
    else{
     batch.push(bind(db,`UPDATE ${paid} SET status='revoked' WHERE id=(SELECT target_approval_id FROM ${qtable} WHERE id=? AND ${won}) AND user_id=? AND status='active'`,q.id,decisionId,q.subject_user_id));
     batch.push(bind(db,`UPDATE mqa_workplace_scope_approvals SET status='revoked' WHERE user_id=(SELECT subject_user_id FROM ${qtable} WHERE id=? AND ${won}) AND status='active'`,q.id,decisionId));
    }
   }
   batch.push(audit(db,actor.user_id,'workplace_request_'+d.decision,q.id,'decision_id=? AND status=?',decisionId,d.decision));
   try{const r=await db.batch(batch);if(r[0]?.meta?.changes!==1)return fail(409,'Request already reviewed or authorization changed')}catch{return fail(409,'Decision not applied; refresh the employee and approval records')}
   return ok({request_id:q.id,status:d.decision});
  }catch{return fail(503,'Paid approval service unavailable')}
 };
})();
