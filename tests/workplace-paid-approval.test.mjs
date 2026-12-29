import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
const tid='11111111-1111-4111-8111-111111111111',oid='22222222-2222-4222-8222-222222222222';
const now=Date.parse('2024-12-25T12:00:00Z');
const session={session_id:'session',user_id:'staff'};
const date='2024-12-24 12:00:00';
const end='2099-12-31T13:00:00Z';
const migrations={
  "mqa-workplace-session-identity-STAGING.sql": "-- STAGING ONLY \u2014 confirm deployed auth_sessions_v2 and users schema first.\n-- No employee access, Microsoft consent, group membership or existing row changes.\n-- Records only proof metadata associated with the EXISTING Portal session.\n-- No raw bearer tokens, Microsoft ID tokens, passwords, or refresh tokens.\nCREATE TABLE IF NOT EXISTS mqa_workplace_session_identities (\n session_id TEXT PRIMARY KEY REFERENCES auth_sessions_v2(id) ON DELETE CASCADE,\n user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,\n tenant_id TEXT NOT NULL CHECK(length(tenant_id)=36),\n object_id TEXT NOT NULL CHECK(length(object_id)=36),\n approved_link_id TEXT NOT NULL,\n verified_at TEXT NOT NULL,\n expires_at TEXT NOT NULL,\n CHECK(julianday(verified_at) IS NOT NULL),\n CHECK(julianday(expires_at) IS NOT NULL),\n CHECK(julianday(expires_at)>julianday(verified_at))\n);\nCREATE INDEX IF NOT EXISTS idx_workplace_session_identity_user\n ON mqa_workplace_session_identities(user_id);\n",
  "mqa-sharepoint-workplace-registration.sql": "-- STAGED ONLY. Back up and review the deployed D1 schema before applying.\n-- Registration is disabled initially. This migration does NOT grant permissions,\n-- create a SharePoint site, create a user, or alter approved assignments.\nCREATE TABLE IF NOT EXISTS mqa_workplace_resources (\n resource_id TEXT PRIMARY KEY,\n display_name TEXT NOT NULL,\n url TEXT NOT NULL UNIQUE,\n access_policy TEXT NOT NULL,\n permission TEXT NOT NULL CHECK(permission IN ('read')),\n enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),\n created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP\n);\nINSERT OR IGNORE INTO mqa_workplace_resources\n (resource_id, display_name, url, access_policy, permission, enabled)\nVALUES ('sharepoint_home', 'MQA+ Digital Workplace \u2014 Home',\n 'https://mcultural.sharepoint.com/', 'approved_paid_employee', 'read', 0);\n",
  "mqa-workplace-paid-scope-approvals-STAGING.sql": "-- STAGING ONLY. These empty tables supplement (do not replace) MQA+ access and HR.\n-- No users are enrolled, no grants seeded, no SharePoint group permissions changed.\n-- Existing HR classifications E and LD do not prove paid employment.\n-- Only an approved future Admin review workflow may insert or revoke approval rows.\nCREATE TABLE IF NOT EXISTS mqa_workplace_paid_approvals (\n id TEXT PRIMARY KEY,\n user_id TEXT NOT NULL UNIQUE REFERENCES users(id),\n personnel_id TEXT NOT NULL UNIQUE REFERENCES mqa_hr_personnel(id),\n status TEXT NOT NULL CHECK(status IN ('active','revoked')),\n pay_class TEXT NOT NULL CHECK(pay_class IN ('paid')),\n requested_by TEXT NOT NULL REFERENCES users(id),\n approved_by TEXT NOT NULL REFERENCES users(id),\n approved_at TEXT NOT NULL CHECK(julianday(approved_at) IS NOT NULL),\n starts_at TEXT NOT NULL CHECK(julianday(starts_at) IS NOT NULL),\n ends_at TEXT CHECK(ends_at IS NULL OR (julianday(ends_at) IS NOT NULL AND julianday(ends_at)>julianday(starts_at))),\n CHECK(approved_by<>user_id AND approved_by<>requested_by)\n);\nCREATE TABLE IF NOT EXISTS mqa_workplace_scope_approvals (\n id TEXT PRIMARY KEY,\n user_id TEXT NOT NULL REFERENCES users(id),\n assignment_id TEXT NOT NULL REFERENCES mqa_access_assignments(id),\n tenant_id TEXT NOT NULL CHECK(length(tenant_id)=36),\n object_id TEXT NOT NULL CHECK(length(object_id)=36),\n resource_id TEXT NOT NULL CHECK(resource_id IN ('executive','coalition','volunteers','hr','sponsorship','latin-pride','volunteer-support','wellness')),\n status TEXT NOT NULL CHECK(status IN ('active','revoked')),\n minimum_permission TEXT NOT NULL CHECK(minimum_permission='read'),\n requested_by TEXT NOT NULL REFERENCES users(id),\n approved_by TEXT NOT NULL REFERENCES users(id),\n approved_at TEXT NOT NULL CHECK(julianday(approved_at) IS NOT NULL),\n starts_at TEXT NOT NULL CHECK(julianday(starts_at) IS NOT NULL),\n ends_at TEXT CHECK(ends_at IS NULL OR (julianday(ends_at) IS NOT NULL AND julianday(ends_at)>julianday(starts_at))),\n CHECK(approved_by<>user_id AND approved_by<>requested_by),\n UNIQUE(user_id,assignment_id,resource_id,tenant_id,object_id)\n);\nCREATE INDEX IF NOT EXISTS idx_workplace_scope_user ON mqa_workplace_scope_approvals(user_id,status);\n",
  "mqa-workplace-approval-requests-STAGING.sql": "-- STAGING ONLY. Apply after the paid/scope approval tables. No seeded users or grants.\nCREATE TABLE IF NOT EXISTS mqa_workplace_approval_requests (\n id TEXT PRIMARY KEY,\n subject_user_id TEXT NOT NULL REFERENCES users(id),\n kind TEXT NOT NULL CHECK(kind IN ('paid_confirm','scope_confirm','paid_revoke','scope_revoke')),\n personnel_id TEXT REFERENCES mqa_hr_personnel(id),\n assignment_id TEXT REFERENCES mqa_access_assignments(id),\n resource_id TEXT,\n tenant_id TEXT,\n object_id TEXT,\n target_approval_id TEXT,\n paid_approval_id TEXT,\n position_code TEXT,\n department_id TEXT,\n role_proof_id TEXT,\n identity_proof_id TEXT,\n reason TEXT NOT NULL CHECK(length(reason) BETWEEN 12 AND 500),\n requested_by TEXT NOT NULL REFERENCES users(id),\n requested_at TEXT NOT NULL,\n status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),\n reviewed_by TEXT REFERENCES users(id),\n reviewed_at TEXT,\n decision_id TEXT UNIQUE,\n CHECK(requested_by<>subject_user_id),\n CHECK(reviewed_by IS NULL OR (reviewed_by<>requested_by AND reviewed_by<>subject_user_id)),\n CHECK((status='pending' AND reviewed_by IS NULL AND reviewed_at IS NULL AND decision_id IS NULL)\n    OR (status IN ('approved','rejected') AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND decision_id IS NOT NULL)),\n CHECK((kind='paid_confirm' AND personnel_id IS NOT NULL AND assignment_id IS NOT NULL AND role_proof_id IS NOT NULL AND resource_id IS NULL)\n    OR (kind='scope_confirm' AND assignment_id IS NOT NULL AND resource_id IS NOT NULL AND tenant_id IS NOT NULL AND object_id IS NOT NULL AND paid_approval_id IS NOT NULL AND role_proof_id IS NOT NULL AND identity_proof_id IS NOT NULL)\n    OR (kind='paid_revoke' AND target_approval_id IS NOT NULL)\n    OR (kind='scope_revoke' AND target_approval_id IS NOT NULL AND resource_id IS NOT NULL))\n);\nCREATE UNIQUE INDEX IF NOT EXISTS idx_workplace_pending_request\n ON mqa_workplace_approval_requests(subject_user_id,kind,ifnull(assignment_id,''),ifnull(resource_id,''),ifnull(target_approval_id,''))\n WHERE status='pending';\nCREATE INDEX IF NOT EXISTS idx_workplace_request_status ON mqa_workplace_approval_requests(status,requested_at);\n",
  "mqa-workplace-home-provisioning-STAGING.sql": "-- STAGING ONLY. Apply AFTER registration, paid approvals, and request journal.\n-- Empty ledger for exact Home Site membership operations. No real users, grants,\n-- credentials, group IDs, tenant ID or activation flag are seeded.\nCREATE TABLE IF NOT EXISTS mqa_workplace_home_provisioning (\n id TEXT PRIMARY KEY,\n user_id TEXT NOT NULL REFERENCES users(id),\n tenant_id TEXT NOT NULL CHECK(length(tenant_id)=36),\n object_id TEXT NOT NULL CHECK(length(object_id)=36),\n approval_request_id TEXT NOT NULL UNIQUE REFERENCES mqa_workplace_approval_requests(id),\n approval_decision_id TEXT NOT NULL,\n site_group_id INTEGER NOT NULL CHECK(site_group_id>0),\n site_principal_id INTEGER NOT NULL CHECK(site_principal_id>0),\n status TEXT NOT NULL CHECK(status IN ('pending_add','provisioned','pending_remove','manual_review','revoked')),\n requested_at TEXT NOT NULL CHECK(julianday(requested_at) IS NOT NULL),\n updated_at TEXT NOT NULL CHECK(julianday(updated_at) IS NOT NULL),\n add_receipt_id TEXT CHECK(add_receipt_id IS NULL OR length(add_receipt_id)=36),\n add_confirmed_at TEXT CHECK(add_confirmed_at IS NULL OR julianday(add_confirmed_at) IS NOT NULL),\n revoke_request_id TEXT UNIQUE REFERENCES mqa_workplace_approval_requests(id),\n remove_receipt_id TEXT CHECK(remove_receipt_id IS NULL OR length(remove_receipt_id)=36),\n remove_confirmed_at TEXT CHECK(remove_confirmed_at IS NULL OR julianday(remove_confirmed_at) IS NOT NULL),\n CHECK(status NOT IN ('provisioned','pending_remove','revoked') OR (add_receipt_id IS NOT NULL AND add_confirmed_at IS NOT NULL)),\n CHECK(status NOT IN ('pending_remove','revoked') OR revoke_request_id IS NOT NULL),\n CHECK(status<>'revoked' OR remove_confirmed_at IS NOT NULL)\n);\n-- A pending or uncertain operation still locks the person AND exact Microsoft object.\n-- Never overwrite it or automatically retry an unconfirmed remote call.\nCREATE UNIQUE INDEX IF NOT EXISTS idx_workplace_home_active_user\n ON mqa_workplace_home_provisioning(user_id) WHERE status<>'revoked';\nCREATE UNIQUE INDEX IF NOT EXISTS idx_workplace_home_active_principal\n ON mqa_workplace_home_provisioning(tenant_id,object_id,site_group_id) WHERE status<>'revoked';\nCREATE UNIQUE INDEX IF NOT EXISTS idx_workplace_home_active_site_user\n ON mqa_workplace_home_provisioning(site_group_id,site_principal_id) WHERE status<>'revoked';\n"
};
const migration=n=>migrations[n];
function fixture(){
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec(`PRAGMA foreign_keys=ON;
 -- Relevant columns match actual 7ee10ed8 D1 metadata; all contents synthetic.
 CREATE TABLE users(id TEXT PRIMARY KEY,status TEXT NOT NULL,email_verified INTEGER NOT NULL,first_name TEXT,last_name TEXT);
 CREATE TABLE roles(id TEXT PRIMARY KEY,name TEXT);
 CREATE TABLE user_roles(user_id TEXT,role_id TEXT);
 CREATE TABLE auth_sessions_v2(id TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id),expires_at TEXT,revoked_at TEXT);
 CREATE TABLE mqa_microsoft_identities(user_id TEXT PRIMARY KEY REFERENCES users(id),tenant_id TEXT NOT NULL,object_id TEXT NOT NULL,linked_by TEXT NOT NULL REFERENCES users(id),linked_at TEXT NOT NULL,UNIQUE(tenant_id,object_id));
 CREATE TABLE mqa_microsoft_link_audit(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,tenant_id TEXT NOT NULL,object_id TEXT NOT NULL,approved_by TEXT NOT NULL,action TEXT NOT NULL,created_at TEXT NOT NULL);
 CREATE TABLE mqa_hr_personnel(id TEXT PRIMARY KEY,user_id TEXT UNIQUE,current_classification TEXT NOT NULL,status TEXT NOT NULL);
 CREATE TABLE mqa_access_positions(id TEXT PRIMARY KEY,code TEXT NOT NULL UNIQUE,category TEXT NOT NULL,active INTEGER NOT NULL);
 CREATE TABLE mqa_departments(id TEXT PRIMARY KEY,active INTEGER NOT NULL);
 CREATE TABLE mqa_access_assignments(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),position_id TEXT NOT NULL REFERENCES mqa_access_positions(id),department_id TEXT,status TEXT NOT NULL,starts_at TEXT,ends_at TEXT,approved_by TEXT REFERENCES users(id),approved_at TEXT,created_by TEXT NOT NULL REFERENCES users(id));
 CREATE TABLE mqa_access_requests(id TEXT PRIMARY KEY,subject_user_id TEXT REFERENCES users(id),requested_by TEXT NOT NULL REFERENCES users(id),action TEXT NOT NULL CHECK(action IN ('invite','assign','change','remove','suspend','reactivate')),requested_changes_json TEXT NOT NULL,status TEXT NOT NULL,reviewed_by TEXT REFERENCES users(id),reviewed_at TEXT);
 CREATE TABLE mqa_access_invitations(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),accepted_at TEXT,revoked_at TEXT);
 CREATE TABLE mqa_access_audit(id TEXT PRIMARY KEY,actor_user_id TEXT REFERENCES users(id),subject_user_id TEXT REFERENCES users(id),action TEXT NOT NULL,details_json TEXT);
 INSERT INTO users VALUES('staff','active',1,'Test','Employee'),('reviewer','active',1,'Test','COO'),('requester','active',1,'Test','CEO'),('other','active',1,'Test','Admin');
 INSERT INTO auth_sessions_v2 VALUES('session','staff','2099-12-31T13:00:00Z',NULL),('password','staff','2099-12-31T13:00:00Z',NULL);
 INSERT INTO roles VALUES('ceo','CEO'),('coo','COO'),('admin','Administrator');
 INSERT INTO user_roles VALUES('requester','ceo'),('reviewer','coo'),('other','admin');
 INSERT INTO auth_sessions_v2 VALUES('session-requester','requester','2099-12-31T13:00:00Z',NULL),('session-reviewer','reviewer','2099-12-31T13:00:00Z',NULL),('session-other','other','2099-12-31T13:00:00Z',NULL);
 INSERT INTO mqa_hr_personnel VALUES('hr1','staff','E','active'),('hr2','other','E','active');
 INSERT INTO mqa_access_positions VALUES('pos','staff','staff',1);
 INSERT INTO mqa_departments VALUES('community_programs',1);
 INSERT INTO mqa_access_assignments VALUES('assignment','staff','pos','community_programs','active',NULL,NULL,'reviewer','${date}','requester');
 INSERT INTO mqa_access_invitations VALUES('invitation','staff','${date}',NULL);
 INSERT INTO mqa_access_requests VALUES('req',NULL,'requester','invite','{"invitation_id":"invitation","position_code":"staff","department":"community_programs"}','approved','reviewer','2024-12-23 11:00:00');
 INSERT INTO mqa_access_audit VALUES('accepted','staff','staff','invitation_accepted','{"invitation_id":"invitation","position_code":"staff"}');
 INSERT INTO mqa_microsoft_identities VALUES('staff','${tid}','${oid}','reviewer','${date}');
 INSERT INTO mqa_microsoft_link_audit VALUES('ms-approval','staff','${tid}','${oid}','reviewer','approved','${date}');`);
 for(const n of ['mqa-workplace-session-identity-STAGING.sql','mqa-sharepoint-workplace-registration.sql','mqa-workplace-paid-scope-approvals-STAGING.sql','mqa-workplace-approval-requests-STAGING.sql','mqa-workplace-home-provisioning-STAGING.sql'])sqlite.exec(migration(n));
 const db={prepare:sql=>({bind:(...args)=>({first:async()=>sqlite.prepare(sql).get(...args)||null,all:async()=>({results:sqlite.prepare(sql).all(...args)}),run:async()=>({meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}})})}),batch:async statements=>{sqlite.exec('BEGIN');try{const results=[];for(const stmt of statements)results.push(await stmt.run());sqlite.exec('COMMIT');return results}catch(e){sqlite.exec('ROLLBACK');throw e}}};
 const paid=()=>sqlite.prepare("INSERT INTO mqa_workplace_paid_approvals VALUES('paid','staff','hr1','active','paid','requester','reviewer',?,?,NULL)").run(date,date);
 const scope=()=>sqlite.prepare("INSERT INTO mqa_workplace_scope_approvals VALUES('scope','staff','assignment',?,?,'hr','active','read','requester','reviewer',?,?,NULL)").run(tid,oid,date,date);
 sqlite.exec("ALTER TABLE auth_sessions_v2 ADD COLUMN token_hash TEXT; UPDATE auth_sessions_v2 SET token_hash='test-'||user_id; UPDATE auth_sessions_v2 SET token_hash='test-password' WHERE id='password'");
 const env={DB:db,MS_TENANT_ID:tid};
 return {sqlite,db,env,paid,scope,close:()=>sqlite.close()};
}
const source=readFileSync(new URL('../cloudflare/workplace-paid-approval-overlay.js',import.meta.url),'utf8');
const handler=new Function('corsHeaders','getBearerToken','sha256',source+'\nreturn mqaWorkplacePaidApproval;')(
 ()=>({'Content-Type':'application/json'}),req=>req.headers.get('Authorization')?.match(/^Bearer (.+)$/)?.[1]??null,async raw=>raw
);
const base='https://test.invalid/access-api/workplace-admin/paid';
const call=async(f,actor='requester',path='',body,method=body?'POST':'GET')=>{
 const res=await handler(new Request(base+path,{method,headers:{...(actor?{Authorization:'Bearer test-'+actor}:{}),'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined}),f.env);
 assert.equal(res.headers.get('Cache-Control'),'private, no-store');return {http:res.status,...await res.json()};
};
const on=f=>f.env.MQA_WORKPLACE_PAID_APPROVAL_ENABLED='true';
const request=(extra={})=>({subject_user_id:'staff',kind:'paid_confirm',assignment_id:'assignment',reason:'Verified paid employee role for workplace.',confirmed:true,...extra});
const count=(f,t)=>f.sqlite.prepare('SELECT count(*) n FROM '+t).get().n;
const changes=f=>f.sqlite.prepare('SELECT total_changes() n').get().n;
const ledger=f=>f.sqlite.prepare("SELECT * FROM mqa_workplace_paid_approvals WHERE user_id='staff'").get();
const create=async(f,body=request())=>{const r=await call(f,'requester','/requests',body);assert.equal(r.http,201,JSON.stringify(r));return r.request_id};
const decide=(f,id,decision='approved',actor='reviewer')=>call(f,actor,'/decision',{request_id:id,decision,confirmed:true});
test('default off, exact routes, employee flags strict and disabled Home mandatory',async()=>{const f=fixture();try{
 assert.equal((await call(f)).http,404);on(f);
 for(const key of ['MQA_WORKPLACE_STAGE_ENABLED','MQA_WORKPLACE_NATIVE_READ_ENABLED','MQA_WORKPLACE_HOME_PILOT_WRITE_ENABLED']){
  for(const v of ['true','TRUE','unexpected']){f.env[key]=v;assert.equal((await call(f)).http,404)}f.env[key]='false';
 }
 assert.equal((await call(f,'requester','/scope')).http,404);
 assert.equal((await call(f,'requester','?user_id=staff')).http,400);
 assert.equal((await call(f,'requester','/requests',null,'GET')).http,405);
 f.sqlite.exec("UPDATE mqa_workplace_resources SET enabled=1");
 assert.equal((await call(f)).http,409);
}finally{f.close()}});
test('only valid executives receive details or make paid approval requests; no session mutation',async()=>{const f=fixture();try{on(f);const c=changes(f);
 for(const [u,status] of [[null,401],['staff',403],['other',403],['requester',200],['reviewer',200]])assert.equal((await call(f,u)).http,status);
 assert.equal((await call(f,'requester','/employee?user_id=requester')).http,403);
 const detail=await call(f,'requester','/employee?user_id=staff');assert.equal(detail.http,200,JSON.stringify(detail));assert.equal(detail.employee.assignments.length,1);
 assert.equal(detail.employee.pending,false);assert.equal(detail.employee.paid,null);
 assert.equal(changes(f),c);
}finally{f.close()}});
test('request, second executive approval, audit and lifecycle-compatible ledger; no native mutation',async()=>{const f=fixture();try{on(f);
 const initialAudit=count(f,'mqa_access_audit');const initialSession=JSON.stringify(f.sqlite.prepare('SELECT * FROM auth_sessions_v2').all());
 const rid=await create(f);assert.equal(count(f,'mqa_workplace_paid_approvals'),0);assert.equal(count(f,'mqa_access_audit'),initialAudit+1);
 assert.equal((await decide(f,rid,'approved','requester')).http,403);assert.equal((await decide(f,rid,'approved','staff')).http,403);
 assert.equal((await call(f,'reviewer','/requests',request())).http,409);assert.equal((await decide(f,rid)).http,200);
 assert.equal(ledger(f).id,rid);assert.equal(ledger(f).status,'active');assert.equal(count(f,'mqa_access_audit'),initialAudit+2);
 assert.equal((await decide(f,rid)).http,409);
 assert.equal(count(f,'mqa_workplace_home_provisioning'),0);assert.equal(JSON.stringify(f.sqlite.prepare('SELECT * FROM auth_sessions_v2').all()),initialSession);
 assert.equal(f.sqlite.prepare("SELECT enabled FROM mqa_workplace_resources WHERE resource_id='sharepoint_home'").get().enabled,0);
}finally{f.close()}});
test('self, volunteer, forged scope, malformed and duplicate invitation audit rejected',async()=>{const f=fixture();try{on(f);
 for(const b of [request({subject_user_id:'requester'}),request({kind:'scope_confirm'}),request({resource_id:'hr'}),request({confirmed:false}),request({reason:'short'})])assert.equal((await call(f,'requester','/requests',b)).http,400);
 f.sqlite.exec("UPDATE mqa_access_positions SET category='volunteer'");assert.equal((await call(f,'requester','/requests',request())).http,409);
 f.sqlite.exec("UPDATE mqa_access_positions SET category='staff'; INSERT INTO mqa_access_audit SELECT 'copy',actor_user_id,subject_user_id,action,details_json FROM mqa_access_audit WHERE id='accepted'");
 assert.equal((await call(f,'requester','/requests',request())).http,409);assert.equal(count(f,'mqa_workplace_approval_requests'),0);
}finally{f.close()}});
test('stale HR/role, revoked executive or changed requester cannot approve; decision reject still independently available',async()=>{const f=fixture();try{on(f);const rid=await create(f);
 f.sqlite.exec("UPDATE mqa_hr_personnel SET status='inactive' WHERE id='hr1'");assert.equal((await decide(f,rid)).http,409);assert.equal(count(f,'mqa_workplace_paid_approvals'),0);
 f.sqlite.exec("UPDATE mqa_hr_personnel SET status='active' WHERE id='hr1'; DELETE FROM user_roles WHERE user_id='requester'");assert.equal((await decide(f,rid)).http,409);
 assert.equal((await decide(f,rid,'rejected')).http,200);assert.equal(count(f,'mqa_workplace_paid_approvals'),0);
}finally{f.close()}});
test('atomic request authority at commit and atomic stale role rollback',async()=>{const f=fixture();try{on(f);const orig=f.env.DB.batch;
 f.env.DB={...f.db,batch:async stmts=>{f.sqlite.exec("UPDATE auth_sessions_v2 SET revoked_at='2024-01-01' WHERE id='session-requester'");return orig(stmts)}};
 assert.equal((await call(f,'requester','/requests',request())).http,409);assert.equal(count(f,'mqa_workplace_approval_requests'),0);
 f.sqlite.exec("UPDATE auth_sessions_v2 SET revoked_at=NULL WHERE id='session-requester'");f.env.DB=f.db;const rid=await create(f);
 f.env.DB={...f.db,batch:async stmts=>{f.sqlite.exec("UPDATE mqa_access_assignments SET status='ended' WHERE id='assignment'");return orig(stmts)}};
 assert.equal((await decide(f,rid)).http,409);assert.equal(count(f,'mqa_workplace_paid_approvals'),0);assert.equal(f.sqlite.prepare('SELECT status FROM mqa_workplace_approval_requests WHERE id=?').get(rid).status,'pending');
}finally{f.close()}});
test('paid revocation after inactive HR retains prior native ledger, revokes only managed approval records',async()=>{const f=fixture();try{on(f);let rid=await create(f);assert.equal((await decide(f,rid)).http,200);f.scope();
 f.sqlite.exec("UPDATE mqa_hr_personnel SET status='inactive' WHERE id='hr1'");
 rid=await create(f,{subject_user_id:'staff',kind:'paid_revoke',target_approval_id:rid,reason:'Employee departure, review recorded approvals.',confirmed:true});
 assert.equal((await decide(f,rid)).http,200);assert.equal(ledger(f).status,'revoked');assert.equal(f.sqlite.prepare('SELECT status FROM mqa_workplace_scope_approvals').get().status,'revoked');assert.equal(count(f,'mqa_workplace_home_provisioning'),0);
}finally{f.close()}});
test('overlay has no native API calls, new user, role, or session writes',()=>{
 assert.equal(/\bfetch\(|\/groups\/|\/sites\//.test(source),false);
 assert.equal(/(?:INSERT INTO|UPDATE|DELETE FROM)\s+(?:users|user_roles|auth_sessions_v2|mqa_access_assignments|mqa_hr_personnel|mqa_workplace_home_provisioning)\b/i.test(source),false);
});
test('approved paid request appears in the existing lifecycle review as a candidate only',async()=>{const f=fixture();try{on(f);const id=await create(f);assert.equal((await decide(f,id)).http,200);
 f.env.MQA_WORKPLACE_LIFECYCLE_PREVIEW_ENABLED='true';
 const previewSource=readFileSync(new URL('./fixtures/workplace-lifecycle-production-overlay.js',import.meta.url),'utf8');
 const preview=new Function('corsHeaders','getBearerToken','sha256',previewSource+'\nreturn mqaWorkplaceLifecyclePreview;')(()=>({'Content-Type':'application/json'}),req=>req.headers.get('Authorization')?.match(/^Bearer (.+)$/)?.[1],async x=>x);
 const before=changes(f);
 const res=await preview(new Request('https://test.invalid/access-api/workplace-admin/lifecycle-preview',{headers:{Authorization:'Bearer test-requester'}}),f.env);
 const data=await res.json();assert.equal(res.status,200,JSON.stringify(data));assert.equal(data.lifecycle_preview.total,1);assert.equal(data.lifecycle_preview.counts.grant_candidate_check_native,1);assert.equal(data.lifecycle_preview.native_access_verified,false);assert.equal(data.lifecycle_preview.automatic_writes_enabled,false);assert.equal(changes(f),before);assert.equal(count(f,'mqa_workplace_home_provisioning'),0);
}finally{f.close()}});
test('a changed Home registration or revoked reviewer inside the decision batch cannot approve',async()=>{for(const mutate of ["UPDATE mqa_workplace_resources SET enabled=1","UPDATE auth_sessions_v2 SET revoked_at='2024-01-01' WHERE id='session-reviewer'"]){const f=fixture();try{on(f);const rid=await create(f);const orig=f.env.DB.batch;f.env.DB={...f.db,batch:async stmts=>{f.sqlite.exec(mutate);return orig(stmts)}};assert.equal((await decide(f,rid)).http,409);assert.equal(count(f,'mqa_workplace_paid_approvals'),0);assert.equal(f.sqlite.prepare('SELECT status FROM mqa_workplace_approval_requests WHERE id=?').get(rid).status,'pending');}finally{f.close()}}});
