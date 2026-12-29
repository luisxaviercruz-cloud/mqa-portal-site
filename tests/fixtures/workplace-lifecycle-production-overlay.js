
// BEGIN MQA WORKPLACE LIFECYCLE PREVIEW (independent; default off)
const mqaWorkplaceLifecyclePreview=(()=>{
// Read-only, default-off preview for the existing MQA+ Admin.
// One SELECT snapshot; no Microsoft calls, sessions forged, writes, or permissions inferred.
// A "candidate" is a planning status only. It never authorizes a provisioning operation.
const guid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const flags=['MQA_WORKPLACE_STAGE_ENABLED','MQA_WORKPLACE_NATIVE_READ_ENABLED','MQA_WORKPLACE_HOME_PILOT_WRITE_ENABLED'];
const states=['manual_review','pending_write_review','removal_provenance_required','eligibility_changed_review',
 'pending_revocation_review','recorded_managed_check_native','grant_candidate_check_native','identity_review','approval_or_role_review',
 'awaiting_paid_approval','recorded_revoked','no_current_approval'];
const lifecyclePreviewEnabled=env=>env.MQA_WORKPLACE_LIFECYCLE_PREVIEW_ENABLED==='true'&&flags.every(k=>env[k]==null||env[k]===''||env[k]==='false');
// No names, email addresses, user IDs, role names, HR records, or receipt data in the result.
// The current Home registration must be disabled; any other configuration is unavailable.
async function readLifecyclePreview(env,now=Date.now()){
 if(!lifecyclePreviewEnabled(env)||!guid.test(env.MS_TENANT_ID??'')||!Number.isFinite(now))throw Error('Lifecycle preview unavailable');
 const at=new Date(now).toISOString();
 const sql=`WITH args AS (SELECT ? AS at, ? AS tenant_id),
 home AS (SELECT 1 FROM mqa_workplace_resources WHERE resource_id='sharepoint_home'
  AND url='https://mcultural.sharepoint.com/' AND access_policy='approved_paid_employee' AND permission='read' AND enabled=0),
 latest AS (
 SELECT p.*,ROW_NUMBER() OVER(PARTITION BY p.user_id ORDER BY (p.status<>'revoked') DESC,julianday(p.updated_at) DESC,p.id DESC) rn
 FROM mqa_workplace_home_provisioning p),
 people AS (
 SELECT user_id FROM mqa_workplace_paid_approvals
 UNION SELECT user_id FROM latest WHERE rn=1
 UNION SELECT subject_user_id FROM mqa_workplace_approval_requests WHERE status='pending' AND kind IN ('paid_confirm','paid_revoke')),
 decisions AS (
 SELECT q.* FROM mqa_workplace_approval_requests q CROSS JOIN args t
 WHERE q.status='approved' AND q.kind IN ('paid_confirm','paid_revoke')
 AND q.decision_id IS NOT NULL AND length(q.decision_id)=36
 AND q.requested_by<>q.subject_user_id AND q.reviewed_by<>q.subject_user_id AND q.reviewed_by<>q.requested_by
 AND julianday(q.requested_at)<=julianday(q.reviewed_at) AND julianday(q.reviewed_at)<=julianday(t.at)
 AND (SELECT count(*) FROM mqa_access_audit l WHERE l.subject_user_id=q.subject_user_id AND l.actor_user_id=q.reviewed_by
  AND l.action='workplace_request_approved' AND CASE WHEN json_valid(l.details_json) THEN json_extract(l.details_json,'$.request_id') END=q.id
  AND CASE WHEN json_valid(l.details_json) THEN json_extract(l.details_json,'$.kind') END=q.kind)=1
 ),
 eligible AS (
 SELECT e.user_id,e.id,q.decision_id FROM mqa_workplace_paid_approvals e
 CROSS JOIN args t
 JOIN decisions q ON q.id=e.id AND q.subject_user_id=e.user_id AND q.kind='paid_confirm'
  AND q.personnel_id=e.personnel_id AND q.requested_by=e.requested_by AND q.reviewed_by=e.approved_by AND q.reviewed_at=e.approved_at
 JOIN users u ON u.id=e.user_id JOIN users r ON r.id=e.approved_by
 JOIN mqa_hr_personnel h ON h.id=e.personnel_id AND h.user_id=e.user_id
 JOIN mqa_access_assignments a ON a.id=q.assignment_id AND a.user_id=e.user_id
 JOIN users ar ON ar.id=a.approved_by
 JOIN mqa_access_positions pos ON pos.id=a.position_id AND pos.code=q.position_code
 JOIN mqa_access_requests inv ON inv.id=q.role_proof_id AND inv.action='invite' AND inv.status='approved'
 JOIN mqa_access_invitations i ON i.id=CASE WHEN json_valid(inv.requested_changes_json) THEN json_extract(inv.requested_changes_json,'$.invitation_id') END
 WHERE e.status='active' AND e.pay_class='paid' AND e.approved_by<>e.user_id AND e.approved_by<>e.requested_by
 AND lower(u.status)='active' AND u.email_verified=1 AND lower(r.status)='active' AND r.email_verified=1
 AND h.status='active' AND h.current_classification IN ('E','LD')
 AND julianday(e.starts_at)<=julianday(t.at) AND (e.ends_at IS NULL OR julianday(e.ends_at)>julianday(t.at))
 AND a.status='active' AND pos.active=1 AND pos.category IN ('staff','department','executive')
 AND ifnull(a.department_id,'')=ifnull(q.department_id,'')
 AND (a.department_id IS NULL OR EXISTS(SELECT 1 FROM mqa_departments d WHERE d.id=a.department_id AND d.active=1))
 AND lower(ar.status)='active' AND ar.email_verified=1 AND a.approved_by<>e.user_id AND a.approved_by<>a.created_by
 AND julianday(a.approved_at)<=julianday(t.at) AND julianday(coalesce(a.starts_at,a.approved_at))<=julianday(t.at)
 AND (a.ends_at IS NULL OR julianday(a.ends_at)>julianday(t.at))
 AND inv.reviewed_by=a.approved_by AND inv.requested_by=a.created_by AND (inv.subject_user_id IS NULL OR inv.subject_user_id=e.user_id)
 AND i.user_id=e.user_id AND i.revoked_at IS NULL AND julianday(inv.reviewed_at)<=julianday(i.accepted_at)
 AND julianday(i.accepted_at)=julianday(a.approved_at)
 AND CASE WHEN json_valid(inv.requested_changes_json) THEN json_extract(inv.requested_changes_json,'$.position_code') END=pos.code
 AND ifnull(CASE WHEN json_valid(inv.requested_changes_json) THEN json_extract(inv.requested_changes_json,'$.department') END,'')=ifnull(a.department_id,'')
 AND (SELECT count(*) FROM mqa_access_audit l WHERE l.subject_user_id=e.user_id AND l.actor_user_id=e.user_id
 AND l.action='invitation_accepted' AND CASE WHEN json_valid(l.details_json) THEN json_extract(l.details_json,'$.invitation_id') END=i.id)=1
 ),
 linked AS (
 SELECT m.user_id,m.tenant_id,m.object_id FROM mqa_microsoft_identities m CROSS JOIN args t
 WHERE lower(m.tenant_id)=lower(t.tenant_id) AND length(m.object_id)=36 AND m.linked_by<>m.user_id
 AND julianday(m.linked_at)<=julianday(t.at)
 AND (SELECT count(*) FROM mqa_microsoft_link_audit l WHERE l.user_id=m.user_id AND l.tenant_id=m.tenant_id AND l.object_id=m.object_id
 AND l.approved_by=m.linked_by AND l.action='approved')=1
 AND EXISTS(SELECT 1 FROM mqa_microsoft_link_audit l WHERE l.user_id=m.user_id AND l.tenant_id=m.tenant_id AND l.object_id=m.object_id
 AND l.approved_by=m.linked_by AND l.action='approved' AND julianday(l.created_at)>=julianday(m.linked_at)
 AND julianday(l.created_at)<=julianday(t.at))
 ),
 classified AS (
 SELECT x.user_id, CASE
 WHEN p.status='manual_review' THEN 'manual_review'
 WHEN p.status IN ('pending_add','pending_remove') THEN 'pending_write_review'
 WHEN p.status='provisioned' AND (e.status='revoked' AND e.id=p.approval_request_id)
  AND (SELECT count(*) FROM decisions q WHERE q.subject_user_id=x.user_id AND q.kind='paid_revoke' AND q.target_approval_id=p.approval_request_id AND julianday(q.reviewed_at)>=julianday(p.requested_at))=1
  AND EXISTS(SELECT 1 FROM decisions q WHERE q.id=p.approval_request_id AND q.kind='paid_confirm' AND q.subject_user_id=x.user_id AND q.decision_id=p.approval_decision_id)
  AND length(p.add_receipt_id)=36 AND lower(p.tenant_id)=lower(t.tenant_id) THEN 'removal_provenance_required'
 WHEN p.status='provisioned' AND (ok.id IS NULL OR ok.id<>p.approval_request_id OR ok.decision_id<>p.approval_decision_id
  OR m.user_id IS NULL OR lower(m.object_id)<>lower(p.object_id) OR lower(p.tenant_id)<>lower(t.tenant_id)) THEN 'eligibility_changed_review'
 WHEN EXISTS(SELECT 1 FROM mqa_workplace_approval_requests q WHERE q.subject_user_id=x.user_id AND q.status='pending' AND q.kind='paid_revoke') THEN 'pending_revocation_review'
 WHEN p.status='provisioned' THEN 'recorded_managed_check_native'
 WHEN e.status='active' AND ok.id IS NULL THEN 'approval_or_role_review'
 WHEN e.status='active' AND m.user_id IS NULL THEN 'identity_review'
 WHEN e.status='active' AND EXISTS(SELECT 1 FROM mqa_workplace_home_provisioning prior WHERE prior.approval_request_id=e.id) THEN 'manual_review'
 WHEN e.status='active' THEN 'grant_candidate_check_native'
 WHEN EXISTS(SELECT 1 FROM mqa_workplace_approval_requests q WHERE q.subject_user_id=x.user_id AND q.status='pending' AND q.kind='paid_confirm') THEN 'awaiting_paid_approval'
 WHEN p.status='revoked' THEN 'recorded_revoked'
 ELSE 'no_current_approval' END AS state
 FROM people x CROSS JOIN args t LEFT JOIN latest p ON p.user_id=x.user_id AND p.rn=1
 LEFT JOIN mqa_workplace_paid_approvals e ON e.user_id=x.user_id
 LEFT JOIN eligible ok ON ok.user_id=x.user_id
 LEFT JOIN linked m ON m.user_id=x.user_id)
 SELECT state,count(*) AS total FROM classified WHERE EXISTS(SELECT 1 FROM home) GROUP BY state
 UNION ALL SELECT '__registration',count(*) FROM home
 UNION ALL SELECT '__people',count(*) FROM people`;
 const rows=(await env.DB.prepare(sql).bind(at,env.MS_TENANT_ID).all()).results;
 if(!Array.isArray(rows)||rows.some(r=>!Number.isSafeInteger(r.total)||r.total<0)||rows.filter(r=>r.state==='__registration').length!==1||
 rows.find(r=>r.state==='__registration')?.total!==1||rows.filter(r=>r.state==='__people').length!==1)throw Error('Lifecycle preview unavailable');
 const counts=Object.fromEntries(states.map(s=>[s,0]));
 const seen=new Set();
 for(const r of rows){
  if(r.state==='__registration'||r.state==='__people')continue;
  if(!Object.hasOwn(counts,r.state)||seen.has(r.state))throw Error('Lifecycle preview unavailable');
  seen.add(r.state);counts[r.state]=r.total;
 }
 const total=rows.find(r=>r.state==='__people').total;
 if(Object.values(counts).reduce((a,b)=>a+b,0)!==total||!lifecyclePreviewEnabled(env))throw Error('Lifecycle preview unavailable');
 return {source:'portal_records_only',mode:'preview',observed_at:at,total,counts,native_access_verified:false,automatic_writes_enabled:false};
}

async function executiveSession(env, tokenHash) {
 const actor = await env.DB.prepare(`SELECT s.id AS session_id, s.user_id FROM auth_sessions_v2 s
    JOIN users u ON u.id=s.user_id
    WHERE s.token_hash=? AND s.revoked_at IS NULL
    AND julianday(s.expires_at)>julianday('now') AND lower(u.status)='active' AND u.email_verified=1
    LIMIT 1`).bind(tokenHash).first();
 if(!actor) return {status:401};
 const allowed=await env.DB.prepare(`SELECT 1 AS allowed FROM auth_sessions_v2 s JOIN users u ON u.id=s.user_id
    WHERE s.id=? AND s.user_id=? AND s.token_hash=? AND s.revoked_at IS NULL
    AND julianday(s.expires_at)>julianday('now') AND lower(u.status)='active' AND u.email_verified=1
    AND (EXISTS(SELECT 1 FROM user_roles ur JOIN roles r ON r.id=ur.role_id
      WHERE ur.user_id=s.user_id AND lower(replace(replace(r.name,' ','_'),'-','_')) IN ('ceo','coo'))
    OR EXISTS(SELECT 1 FROM mqa_access_assignments a JOIN mqa_access_positions p ON p.id=a.position_id
      WHERE a.user_id=s.user_id AND a.status='active' AND p.active=1 AND p.code IN ('founder_ceo','cofounder_coo')
      AND (a.starts_at IS NULL OR julianday(a.starts_at)<=julianday('now'))
      AND (a.ends_at IS NULL OR julianday(a.ends_at)>julianday('now')))) LIMIT 1`).bind(actor.session_id,actor.user_id,tokenHash).first();
 return allowed ? {status:200,session_id:actor.session_id,user_id:actor.user_id} : {status:403};
}
return async (request,env) => {
 const respond=(data,status)=>{const headers=new Headers(corsHeaders(request));headers.set('Cache-Control','private, no-store');headers.set('Vary','Origin, Authorization, Cookie');return new Response(JSON.stringify(data),{status,headers});};
 const fail=(status,error)=>respond({ok:false,error},status);
 if(!lifecyclePreviewEnabled(env))return fail(404,'Lifecycle preview unavailable');
 if(request.method!=='GET'||new URL(request.url).search)return fail(request.method!=='GET'?405:400,'Only the fixed read-only lifecycle preview is supported');
 try{
  const raw=getBearerToken(request);if(!raw||raw.length>4096)return fail(401,'Sign-in required');
  const tokenHash=await sha256(raw);
  const first=await executiveSession(env,tokenHash);
  if(first.status!==200)return fail(first.status,first.status===401?'Sign-in required':'Executive authorization required');
  const report=await readLifecyclePreview(env);
  const second=await executiveSession(env,tokenHash);
  if(second.status!==200||first.session_id!==second.session_id||first.user_id!==second.user_id)return fail(403,'Executive authorization changed');
  if(!lifecyclePreviewEnabled(env))return fail(409,'Lifecycle preview configuration changed');
  return respond({ok:true,lifecycle_preview:report},200);
 }catch{return fail(503,'Lifecycle preview unavailable');}
};
})();
// END MQA WORKPLACE LIFECYCLE PREVIEW
