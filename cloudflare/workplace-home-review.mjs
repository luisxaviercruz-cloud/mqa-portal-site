// Read-only operations review. The ledger is not live SharePoint or proof of access.
// This module does not import a connector, use credentials, or mutate any table.
const LIMIT=100;
const STATES=new Set(['manual_review','pending_add','pending_remove','recorded_conditions_changed','recorded_provisioned','paid_approval_recorded','recorded_revoked']);

/** Executive-only at the existing Admin route. Prioritize unresolved operations,
 * including inactive users who no longer appear in the eligible employee picker.
 * A missing migration or query error is unavailable, never an empty/healthy queue. */
export async function readHomeReview(db,now){
 const at=new Date(now).toISOString();
 const sql=`WITH latest AS (
 SELECT p.*,ROW_NUMBER() OVER(PARTITION BY p.user_id ORDER BY (p.status<>'revoked') DESC,julianday(p.updated_at) DESC,p.id DESC) AS rn
 FROM mqa_workplace_home_provisioning p
 ), people AS (
 SELECT user_id FROM latest WHERE rn=1
 UNION SELECT user_id FROM mqa_workplace_paid_approvals WHERE status='active'
 ), records AS (
 SELECT u.id AS user_id,u.first_name,u.last_name,
 CASE
 WHEN p.status IN ('manual_review','pending_add','pending_remove') THEN p.status
 WHEN p.status='provisioned' AND NOT EXISTS(
 SELECT 1 FROM mqa_workplace_paid_approvals e
 JOIN mqa_hr_personnel h ON h.id=e.personnel_id AND h.user_id=e.user_id
 JOIN mqa_workplace_approval_requests q ON q.id=e.id AND q.decision_id=p.approval_decision_id AND q.subject_user_id=e.user_id
 JOIN mqa_access_assignments a ON a.id=q.assignment_id AND a.user_id=e.user_id
 JOIN mqa_access_positions pos ON pos.id=a.position_id
 JOIN mqa_microsoft_identities m ON m.user_id=e.user_id AND lower(m.tenant_id)=lower(p.tenant_id) AND lower(m.object_id)=lower(p.object_id)
 WHERE e.user_id=u.id AND e.id=p.approval_request_id AND e.status='active' AND e.pay_class='paid'
 AND q.status='approved' AND q.kind='paid_confirm' AND h.status='active' AND h.current_classification IN ('E','LD')
 AND lower(u.status)='active' AND u.email_verified=1 AND a.status='active' AND pos.active=1
 AND julianday(e.starts_at)<=julianday(?) AND (e.ends_at IS NULL OR julianday(e.ends_at)>julianday(?))
 AND (a.starts_at IS NULL OR julianday(a.starts_at)<=julianday(?)) AND (a.ends_at IS NULL OR julianday(a.ends_at)>julianday(?))
 ) THEN 'recorded_conditions_changed'
 WHEN p.status='provisioned' THEN 'recorded_provisioned'
 WHEN e.status='active' THEN 'paid_approval_recorded'
 WHEN p.status='revoked' THEN 'recorded_revoked'
 END AS state,
 CASE WHEN p.status='revoked' AND e.status='active' THEN e.approved_at ELSE coalesce(p.updated_at,e.approved_at) END AS recorded_at
 FROM people x JOIN users u ON u.id=x.user_id
 LEFT JOIN latest p ON p.user_id=u.id AND p.rn=1
 LEFT JOIN mqa_workplace_paid_approvals e ON e.user_id=u.id
 )
 SELECT user_id,first_name,last_name,state,recorded_at,COUNT(*) OVER() AS total
 FROM records ORDER BY CASE state
 WHEN 'manual_review' THEN 0 WHEN 'pending_remove' THEN 1 WHEN 'pending_add' THEN 2
 WHEN 'recorded_conditions_changed' THEN 3 WHEN 'paid_approval_recorded' THEN 4
 WHEN 'recorded_provisioned' THEN 5 ELSE 6 END,julianday(recorded_at) DESC,user_id LIMIT ${LIMIT}`;
 const rows=(await db.prepare(sql).bind(at,at,at,at).all()).results;
 if(!Array.isArray(rows)||rows.some(r=>!STATES.has(r.state)||!Number.isSafeInteger(r.total)))throw Error('Review unavailable');
 // Whitelist fields: never disclose tenant/object/group/principal IDs, receipts,
 // private configuration or HR/payroll fields. No access verification is returned.
 return {source:'portal_ledger_only',native_access_verified:false,observed_at:at,total:rows[0]?.total??0,
  records:rows.map(({user_id,first_name,last_name,state,recorded_at})=>({user_id,first_name,last_name,state,recorded_at}))};
}
