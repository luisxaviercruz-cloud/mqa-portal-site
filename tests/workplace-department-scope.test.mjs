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
  "mqa-workplace-approval-requests-STAGING.sql": "-- STAGING ONLY. Apply after the paid/scope approval tables. No seeded users or grants.\nCREATE TABLE IF NOT EXISTS mqa_workplace_approval_requests (\n id TEXT PRIMARY KEY,\n subject_user_id TEXT NOT NULL REFERENCES users(id),\n kind TEXT NOT NULL CHECK(kind IN ('paid_confirm','scope_confirm','paid_revoke','scope_revoke')),\n personnel_id TEXT REFERENCES mqa_hr_personnel(id),\n assignment_id TEXT REFERENCES mqa_access_assignments(id),\n resource_id TEXT,\n tenant_id TEXT,\n object_id TEXT,\n target_approval_id TEXT,\n paid_approval_id TEXT,\n position_code TEXT,\n department_id TEXT,\n role_proof_id TEXT,\n identity_proof_id TEXT,\n reason TEXT NOT NULL CHECK(length(reason) BETWEEN 12 AND 500),\n requested_by TEXT NOT NULL REFERENCES users(id),\n requested_at TEXT NOT NULL,\n status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected')),\n reviewed_by TEXT REFERENCES users(id),\n reviewed_at TEXT,\n decision_id TEXT UNIQUE,\n CHECK(requested_by<>subject_user_id),\n CHECK(reviewed_by IS NULL OR (reviewed_by<>requested_by AND reviewed_by<>subject_user_id)),\n CHECK((status='pending' AND reviewed_by IS NULL AND reviewed_at IS NULL AND decision_id IS NULL)\n    OR (status IN ('approved','rejected') AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND decision_id IS NOT NULL)),\n CHECK((kind='paid_confirm' AND personnel_id IS NOT NULL AND assignment_id IS NOT NULL AND role_proof_id IS NOT NULL AND resource_id IS NULL)\n    OR (kind='scope_confirm' AND assignment_id IS NOT NULL AND resource_id IS NOT NULL AND tenant_id IS NOT NULL AND object_id IS NOT NULL AND paid_approval_id IS NOT NULL AND role_proof_id IS NOT NULL AND identity_proof_id IS NOT NULL)\n    OR (kind='paid_revoke' AND target_approval_id IS NOT NULL)\n    OR (kind='scope_revoke' AND target_approval_id IS NOT NULL AND resource_id IS NOT NULL))\n);\nCREATE UNIQUE INDEX IF NOT EXISTS idx_workplace_pending_request\n ON mqa_workplace_approval_requests(subject_user_id,kind,ifnull(assignment_id,''),ifnull(resource_id,''),ifnull(target_approval_id,''))\n WHERE status='pending';\nCREATE INDEX IF NOT EXISTS idx_workplace_request_status ON mqa_workplace_approval_requests(status,requested_at);\n",
  "mqa-workplace-session-identity-STAGING.sql": "-- STAGING ONLY \u2014 confirm deployed auth_sessions_v2 and users schema first.\n-- No employee access, Microsoft consent, group membership or existing row changes.\n-- Records only proof metadata associated with the EXISTING Portal session.\n-- No raw bearer tokens, Microsoft ID tokens, passwords, or refresh tokens.\nCREATE TABLE IF NOT EXISTS mqa_workplace_session_identities (\n session_id TEXT PRIMARY KEY REFERENCES auth_sessions_v2(id) ON DELETE CASCADE,\n user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,\n tenant_id TEXT NOT NULL CHECK(length(tenant_id)=36),\n object_id TEXT NOT NULL CHECK(length(object_id)=36),\n approved_link_id TEXT NOT NULL,\n verified_at TEXT NOT NULL,\n expires_at TEXT NOT NULL,\n CHECK(julianday(verified_at) IS NOT NULL),\n CHECK(julianday(expires_at) IS NOT NULL),\n CHECK(julianday(expires_at)>julianday(verified_at))\n);\nCREATE INDEX IF NOT EXISTS idx_workplace_session_identity_user\n ON mqa_workplace_session_identities(user_id);\n",
  "mqa-workplace-paid-scope-approvals-STAGING.sql": "-- STAGING ONLY. These empty tables supplement (do not replace) MQA+ access and HR.\n-- No users are enrolled, no grants seeded, no SharePoint group permissions changed.\n-- Existing HR classifications E and LD do not prove paid employment.\n-- Only an approved future Admin review workflow may insert or revoke approval rows.\nCREATE TABLE IF NOT EXISTS mqa_workplace_paid_approvals (\n id TEXT PRIMARY KEY,\n user_id TEXT NOT NULL UNIQUE REFERENCES users(id),\n personnel_id TEXT NOT NULL UNIQUE REFERENCES mqa_hr_personnel(id),\n status TEXT NOT NULL CHECK(status IN ('active','revoked')),\n pay_class TEXT NOT NULL CHECK(pay_class IN ('paid')),\n requested_by TEXT NOT NULL REFERENCES users(id),\n approved_by TEXT NOT NULL REFERENCES users(id),\n approved_at TEXT NOT NULL CHECK(julianday(approved_at) IS NOT NULL),\n starts_at TEXT NOT NULL CHECK(julianday(starts_at) IS NOT NULL),\n ends_at TEXT CHECK(ends_at IS NULL OR (julianday(ends_at) IS NOT NULL AND julianday(ends_at)>julianday(starts_at))),\n CHECK(approved_by<>user_id AND approved_by<>requested_by)\n);\nCREATE TABLE IF NOT EXISTS mqa_workplace_scope_approvals (\n id TEXT PRIMARY KEY,\n user_id TEXT NOT NULL REFERENCES users(id),\n assignment_id TEXT NOT NULL REFERENCES mqa_access_assignments(id),\n tenant_id TEXT NOT NULL CHECK(length(tenant_id)=36),\n object_id TEXT NOT NULL CHECK(length(object_id)=36),\n resource_id TEXT NOT NULL CHECK(resource_id IN ('executive','coalition','volunteers','hr','sponsorship','latin-pride','volunteer-support','wellness')),\n status TEXT NOT NULL CHECK(status IN ('active','revoked')),\n minimum_permission TEXT NOT NULL CHECK(minimum_permission='read'),\n requested_by TEXT NOT NULL REFERENCES users(id),\n approved_by TEXT NOT NULL REFERENCES users(id),\n approved_at TEXT NOT NULL CHECK(julianday(approved_at) IS NOT NULL),\n starts_at TEXT NOT NULL CHECK(julianday(starts_at) IS NOT NULL),\n ends_at TEXT CHECK(ends_at IS NULL OR (julianday(ends_at) IS NOT NULL AND julianday(ends_at)>julianday(starts_at))),\n CHECK(approved_by<>user_id AND approved_by<>requested_by),\n UNIQUE(user_id,assignment_id,resource_id,tenant_id,object_id)\n);\nCREATE INDEX IF NOT EXISTS idx_workplace_scope_user ON mqa_workplace_scope_approvals(user_id,status);\n",
  "mqa-sharepoint-workplace-registration.sql": "-- STAGED ONLY. Back up and review the deployed D1 schema before applying.\n-- Registration is disabled initially. This migration does NOT grant permissions,\n-- create a SharePoint site, create a user, or alter approved assignments.\nCREATE TABLE IF NOT EXISTS mqa_workplace_resources (\n resource_id TEXT PRIMARY KEY,\n display_name TEXT NOT NULL,\n url TEXT NOT NULL UNIQUE,\n access_policy TEXT NOT NULL,\n permission TEXT NOT NULL CHECK(permission IN ('read')),\n enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),\n created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP\n);\nINSERT OR IGNORE INTO mqa_workplace_resources\n (resource_id, display_name, url, access_policy, permission, enabled)\nVALUES ('sharepoint_home', 'MQA+ Digital Workplace \u2014 Home',\n 'https://mcultural.sharepoint.com/', 'approved_paid_employee', 'read', 0);\n",
  "mqa-workplace-home-provisioning-STAGING.sql": "-- STAGING ONLY. Apply AFTER registration, paid approvals, and request journal.\n-- Empty ledger for exact Home Site membership operations. No real users, grants,\n-- credentials, group IDs, tenant ID or activation flag are seeded.\nCREATE TABLE IF NOT EXISTS mqa_workplace_home_provisioning (\n id TEXT PRIMARY KEY,\n user_id TEXT NOT NULL REFERENCES users(id),\n tenant_id TEXT NOT NULL CHECK(length(tenant_id)=36),\n object_id TEXT NOT NULL CHECK(length(object_id)=36),\n approval_request_id TEXT NOT NULL UNIQUE REFERENCES mqa_workplace_approval_requests(id),\n approval_decision_id TEXT NOT NULL,\n site_group_id INTEGER NOT NULL CHECK(site_group_id>0),\n site_principal_id INTEGER NOT NULL CHECK(site_principal_id>0),\n status TEXT NOT NULL CHECK(status IN ('pending_add','provisioned','pending_remove','manual_review','revoked')),\n requested_at TEXT NOT NULL CHECK(julianday(requested_at) IS NOT NULL),\n updated_at TEXT NOT NULL CHECK(julianday(updated_at) IS NOT NULL),\n add_receipt_id TEXT CHECK(add_receipt_id IS NULL OR length(add_receipt_id)=36),\n add_confirmed_at TEXT CHECK(add_confirmed_at IS NULL OR julianday(add_confirmed_at) IS NOT NULL),\n revoke_request_id TEXT UNIQUE REFERENCES mqa_workplace_approval_requests(id),\n remove_receipt_id TEXT CHECK(remove_receipt_id IS NULL OR length(remove_receipt_id)=36),\n remove_confirmed_at TEXT CHECK(remove_confirmed_at IS NULL OR julianday(remove_confirmed_at) IS NOT NULL),\n CHECK(status NOT IN ('provisioned','pending_remove','revoked') OR (add_receipt_id IS NOT NULL AND add_confirmed_at IS NOT NULL)),\n CHECK(status NOT IN ('pending_remove','revoked') OR revoke_request_id IS NOT NULL),\n CHECK(status<>'revoked' OR remove_confirmed_at IS NOT NULL)\n);\n-- A pending or uncertain operation still locks the person AND exact Microsoft object.\n-- Never overwrite it or automatically retry an unconfirmed remote call.\nCREATE UNIQUE INDEX IF NOT EXISTS idx_workplace_home_active_user\n ON mqa_workplace_home_provisioning(user_id) WHERE status<>'revoked';\nCREATE UNIQUE INDEX IF NOT EXISTS idx_workplace_home_active_principal\n ON mqa_workplace_home_provisioning(tenant_id,object_id,site_group_id) WHERE status<>'revoked';\nCREATE UNIQUE INDEX IF NOT EXISTS idx_workplace_home_active_site_user\n ON mqa_workplace_home_provisioning(site_group_id,site_principal_id) WHERE status<>'revoked';\n"
};
const migration=n=>{assert.ok(Object.hasOwn(migrations,n),n);return migrations[n]};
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
 const env={DB:db,MS_TENANT_ID:tid,MQA_WORKPLACE_SPO_TENANT_ID:tid,MQA_WORKPLACE_PAID_APPROVAL_ENABLED:'true'};
 return {sqlite,db,env,paid,scope,close:()=>sqlite.close()};
}
const source=readFileSync(new URL('../cloudflare/workplace-department-scope-overlay.js',import.meta.url),'utf8');
const paidSource=readFileSync(new URL('./fixtures/workplace-paid-approval-overlay.js',import.meta.url),'utf8');
const make=(src,name)=>new Function('corsHeaders','getBearerToken','sha256',src+'\nreturn '+name+';')(()=>({'Content-Type':'application/json'}),req=>req.headers.get('Authorization')?.match(/^Bearer (.+)$/)?.[1]??null,async raw=>raw);
const handler=make(source,'mqaWorkplaceScopeApproval'), paidHandler=make(paidSource,'mqaWorkplacePaidApproval');
const base='https://test.invalid/access-api/workplace-admin/';
const call=async(f,actor='requester',path='',body,method=body?'POST':'GET',paid=false)=>{
 const res=await (paid?paidHandler:handler)(new Request(base+(paid?'paid':'scope')+path,{method,headers:{...(actor?{Authorization:'Bearer test-'+actor}:{}),'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined}),f.env);
 assert.equal(res.headers.get('Cache-Control'),'private, no-store');return {http:res.status,...await res.json()};
};
const on=f=>f.env.MQA_WORKPLACE_SCOPE_APPROVAL_ENABLED='true';
const request=(extra={})=>({subject_user_id:'staff',kind:'scope_confirm',assignment_id:'assignment',resource_id:'wellness',reason:'Verified departmental business need for this workspace.',confirmed:true,...extra});
const paidReq={subject_user_id:'staff',kind:'paid_confirm',assignment_id:'assignment',reason:'Verified paid employee role for workplace.',confirmed:true};
const count=(f,t)=>f.sqlite.prepare('SELECT count(*) n FROM '+t).get().n;
const changes=f=>f.sqlite.prepare('SELECT total_changes() n').get().n;
const ledger=f=>f.sqlite.prepare("SELECT * FROM mqa_workplace_scope_approvals WHERE user_id='staff'").all();
const state=(f,rid)=>f.sqlite.prepare('SELECT status FROM mqa_workplace_approval_requests WHERE id=?').get(rid)?.status;
const approvePaid=async f=>{const x=await call(f,'requester','/requests',paidReq,'POST',true);assert.equal(x.http,201,JSON.stringify(x));const y=await call(f,'reviewer','/decision',{request_id:x.request_id,decision:'approved',confirmed:true},'POST',true);assert.equal(y.http,200,JSON.stringify(y));return x.request_id};
const create=async(f,body=request())=>{const r=await call(f,'requester','/requests',body);assert.equal(r.http,201,JSON.stringify(r));return r.request_id};
const decide=(f,id,decision='approved',actor='reviewer')=>call(f,actor,'/decision',{request_id:id,decision,confirmed:true});
const revokeReq=id=>({subject_user_id:'staff',kind:'scope_revoke',target_approval_id:id,reason:'Workspace business need no longer exists.',confirmed:true});
const ready=async()=>{const f=fixture();on(f);await approvePaid(f);return f};
test('independent default-off gates, strict false automation, fixed tenant and Home configuration',async()=>{const f=fixture();try{
 assert.equal((await call(f)).http,404);on(f);
 for(const k of ['MQA_WORKPLACE_STAGE_ENABLED','MQA_WORKPLACE_NATIVE_READ_ENABLED','MQA_WORKPLACE_HOME_PILOT_WRITE_ENABLED']){for(const v of ['true','TRUE','invalid']){f.env[k]=v;assert.equal((await call(f)).http,404)}f.env[k]='false'}
 f.env.MQA_WORKPLACE_PAID_APPROVAL_ENABLED='false';assert.equal((await call(f)).http,404);f.env.MQA_WORKPLACE_PAID_APPROVAL_ENABLED='true';
 f.env.MQA_WORKPLACE_SPO_TENANT_ID=oid;assert.equal((await call(f)).http,409);f.env.MQA_WORKPLACE_SPO_TENANT_ID=tid;
 f.sqlite.exec("UPDATE mqa_workplace_resources SET enabled=1");assert.equal((await call(f)).http,409);
}finally{f.close()}});
test('only executive reads; no native/HR/session writes; no identity IDs returned; exact catalog',async()=>{const f=await ready();try{
 const before=changes(f);
 for(const [u,s] of [[null,401],['staff',403],['other',403],['requester',200],['reviewer',200]])assert.equal((await call(f,u)).http,s);
 const r=await call(f);assert.deepEqual(r.catalog.map(x=>x.resource_id).sort(),['latin-pride','sponsorship','volunteer-support','volunteers','wellness']);
 assert.equal((await call(f,'requester','/employee?user_id=requester')).http,403);
 assert.equal((await call(f,'requester','/employee?user_id=staff&extra=x')).http,400);
 assert.equal((await call(f,'requester','/requests',null,'GET')).http,405);
 const a=await call(f,'requester','/employee?user_id=staff');assert.equal(a.http,200,JSON.stringify(a));
 assert.equal(a.employee.paid_verified,true);assert.equal(a.employee.identity_verified,true);
 assert.deepEqual(a.employee.assignments[0].resources,['wellness']);
 assert.equal(JSON.stringify(a).includes(tid),false);assert.equal(JSON.stringify(a).includes(oid),false);assert.equal(changes(f),before);
}finally{f.close()}});
test('approved paid record and its exact audit are required, HR assignment alone is not pay approval',async()=>{const f=fixture();try{on(f);
 assert.equal((await call(f,'requester','/requests',request())).http,409);
 f.paid();assert.equal((await call(f,'requester','/requests',request())).http,409);
 f.sqlite.exec("DELETE FROM mqa_workplace_paid_approvals");await approvePaid(f);
 f.sqlite.exec("DELETE FROM mqa_access_audit WHERE action='workplace_request_approved'");
 assert.equal((await call(f,'requester','/requests',request())).http,409);
}finally{f.close()}});
test('restricted HR, executive, independent coalition, unknown, cross-department and self requests fail',async()=>{const f=await ready();try{
 for(const resource_id of ['hr','executive','coalition','https://unknown.invalid','sharepoint_home'])assert.equal((await call(f,'requester','/requests',request({resource_id}))).http,400);
 for(const resource_id of ['sponsorship','latin-pride','volunteers','volunteer-support'])assert.equal((await call(f,'requester','/requests',request({resource_id}))).http,409);
 for(const input of [request({subject_user_id:'requester'}),request({tenant_id:tid}),request({confirmed:false}),request({minimum_permission:'write'}),request({reason:'short'}),request({kind:'paid_confirm'})])assert.equal((await call(f,'requester','/requests',input)).http,400);
 assert.equal(ledger(f).length,0);
}finally{f.close()}});
test('exact department IDs and position categories enforce direction; housing has no eligible site',async()=>{for(const [dep,expected] of [['events_development',['sponsorship','latin-pride']],['volunteer_services_engagement',['volunteers','volunteer-support']],['housing_support_services',[]]]){const f=await ready();try{
 f.sqlite.prepare('INSERT INTO mqa_departments VALUES(?,1)').run(dep);f.sqlite.prepare('UPDATE mqa_access_assignments SET department_id=?').run(dep);
 f.sqlite.prepare("UPDATE mqa_access_requests SET requested_changes_json=json_set(requested_changes_json,'$.department',?)").run(dep);
 const a=await call(f,'requester','/employee?user_id=staff');assert.equal(a.http,200,JSON.stringify(a));assert.deepEqual(a.employee.assignments.flatMap(x=>x.resources),expected);
 if(expected.length)assert.equal((await call(f,'requester','/requests',request({resource_id:expected[0]}))).http,201);
 else assert.equal((await call(f,'requester','/requests',request())).http,409);
}finally{f.close()}}});
test('unpaid, executive, volunteer, board, invalid department roles are not grantable',async()=>{for(const [code,cat] of [['volunteer','volunteer'],['ambassador','ambassador'],['founder_ceo','executive'],['board_chair','board'],['staff','department']]){const f=await ready();try{
 f.sqlite.prepare('UPDATE mqa_access_positions SET code=?,category=?').run(code,cat);f.sqlite.prepare("UPDATE mqa_access_requests SET requested_changes_json=json_set(requested_changes_json,'$.position_code',?)").run(code);
 assert.equal((await call(f,'requester','/requests',request())).http,409);
}finally{f.close()}}});
test('invalid, unapproved, duplicate or former Microsoft link fails; never uses email as proof',async()=>{for(const sql of [
 "DELETE FROM mqa_microsoft_link_audit","UPDATE mqa_microsoft_identities SET linked_by='staff'","UPDATE mqa_microsoft_identities SET object_id='11111111-1111-1111-1111-not-a-guidxx'",
 "INSERT INTO mqa_microsoft_link_audit SELECT 'dup',user_id,tenant_id,object_id,approved_by,action,created_at FROM mqa_microsoft_link_audit","UPDATE mqa_microsoft_link_audit SET created_at='2020-01-01'"
 ]){const f=await ready();try{f.sqlite.exec(sql);assert.equal((await call(f,'requester','/requests',request())).http,409);assert.equal(ledger(f).length,0)}finally{f.close()}}});
test('separate decisions, exact read-only record, audit; no grants, roles or native ledger',async()=>{const f=await ready();try{
 const audit=count(f,'mqa_access_audit'),sessions=JSON.stringify(f.sqlite.prepare('SELECT * FROM auth_sessions_v2').all());
 const rid=await create(f);assert.equal(ledger(f).length,0);assert.equal(count(f,'mqa_access_audit'),audit+1);
 assert.equal((await decide(f,rid,'approved','requester')).http,403);
 assert.equal((await decide(f,rid,'approved','staff')).http,403);
 assert.equal((await call(f,'reviewer','/requests',request())).http,409);
 assert.equal((await decide(f,rid)).http,200);assert.equal(ledger(f).length,1);
 assert.deepEqual([ledger(f)[0].id,ledger(f)[0].resource_id,ledger(f)[0].minimum_permission,ledger(f)[0].status],[rid,'wellness','read','active']);
 assert.equal(count(f,'mqa_access_audit'),audit+2);assert.equal((await decide(f,rid)).http,409);
 assert.equal((await call(f,'requester','/requests',request())).http,409);
 assert.equal(count(f,'mqa_workplace_home_provisioning'),0);assert.equal(JSON.stringify(f.sqlite.prepare('SELECT * FROM auth_sessions_v2').all()),sessions);
 assert.equal(f.sqlite.prepare("SELECT enabled FROM mqa_workplace_resources WHERE resource_id='sharepoint_home'").get().enabled,0);
}finally{f.close()}});
test('stale HR/role/paid/identity/department at approval never records approval',async()=>{for(const sql of [
 "UPDATE mqa_hr_personnel SET status='inactive'","UPDATE mqa_access_assignments SET status='ended'","UPDATE mqa_departments SET active=0",
 "UPDATE mqa_workplace_paid_approvals SET status='revoked'","DELETE FROM mqa_microsoft_identities","DELETE FROM mqa_microsoft_link_audit","DELETE FROM user_roles WHERE user_id='requester'"
 ]){const f=await ready();try{const rid=await create(f);f.sqlite.exec(sql);assert.equal((await decide(f,rid)).http,409);assert.equal(state(f,rid),'pending');assert.equal(ledger(f).length,0);assert.equal((await decide(f,rid,'rejected')).http,200)}finally{f.close()}}});
test('paid revocation pending blocks scope approval, then paid cascade and scope rejection remain safe',async()=>{const f=await ready();try{
 const rid=await create(f);const p=f.sqlite.prepare('SELECT id FROM mqa_workplace_paid_approvals').get().id;
 const r=await call(f,'requester','/requests',{subject_user_id:'staff',kind:'paid_revoke',target_approval_id:p,reason:'Verified end of paid employment relationship.',confirmed:true},'POST',true);assert.equal(r.http,201,JSON.stringify(r));
 assert.equal((await decide(f,rid)).http,409);assert.equal(ledger(f).length,0);
 const x=await call(f,'reviewer','/decision',{request_id:r.request_id,decision:'approved',confirmed:true},'POST',true);assert.equal(x.http,200,JSON.stringify(x));
 assert.equal((await decide(f,rid,'rejected')).http,200);assert.equal(count(f,'mqa_workplace_home_provisioning'),0);
}finally{f.close()}});
test('atomic request failure and stale approval during batch roll back',async()=>{const f=await ready();try{
 const orig=f.db.batch;f.env.DB={...f.db,batch:async s=>{f.sqlite.exec("UPDATE mqa_departments SET active=0");return orig(s)}};
 assert.equal((await call(f,'requester','/requests',request())).http,409);
 assert.equal(f.sqlite.prepare("SELECT count(*) n FROM mqa_workplace_approval_requests WHERE kind='scope_confirm'").get().n,0);
 f.sqlite.exec("UPDATE mqa_departments SET active=1");f.env.DB=f.db;const rid=await create(f);
 f.env.DB={...f.db,batch:async s=>{f.sqlite.exec("DELETE FROM mqa_microsoft_link_audit");return orig(s)}};
 assert.equal((await decide(f,rid)).http,409);assert.equal(state(f,rid),'pending');assert.equal(ledger(f).length,0);
}finally{f.close()}});
test('atomic authorization/Home changes at commit block decisions',async()=>{for(const sql of ["UPDATE auth_sessions_v2 SET revoked_at='2024-01-01' WHERE id='session-reviewer'","UPDATE mqa_workplace_resources SET enabled=1","DELETE FROM user_roles WHERE user_id='requester'"]){const f=await ready();try{
 const rid=await create(f);const orig=f.db.batch;f.env.DB={...f.db,batch:async s=>{f.sqlite.exec(sql);return orig(s)}};
 assert.equal((await decide(f,rid)).http,409);assert.equal(state(f,rid),'pending');assert.equal(ledger(f).length,0)
}finally{f.close()}}});
test('revocation can be recorded after departure or identity removal; no native removal; restricted site not modified',async()=>{const f=await ready();try{
 const rid=await create(f);assert.equal((await decide(f,rid)).http,200);f.scope();
 f.sqlite.exec("UPDATE mqa_hr_personnel SET status='inactive'; DELETE FROM mqa_microsoft_identities");
 assert.equal((await call(f,'requester','/requests',revokeReq('scope'))).http,409);
 const r=await create(f,revokeReq(rid));assert.equal((await decide(f,r)).http,200);
 assert.equal(ledger(f).find(x=>x.id===rid).status,'revoked');assert.equal(ledger(f).find(x=>x.id==='scope').status,'active');assert.equal(count(f,'mqa_workplace_home_provisioning'),0)
}finally{f.close()}});
test('revoked scope may be independently re-approved, not silently resurrected',async()=>{const f=await ready();try{
 let rid=await create(f);assert.equal((await decide(f,rid)).http,200);
 const rv=await create(f,revokeReq(rid));assert.equal((await decide(f,rv)).http,200);assert.equal(ledger(f)[0].status,'revoked');
 rid=await create(f);assert.equal(ledger(f)[0].status,'revoked');assert.equal((await decide(f,rid)).http,200);assert.equal(ledger(f)[0].id,rid);assert.equal(ledger(f)[0].status,'active');
}finally{f.close()}});
test('no native API calls, no user/role/session/identity/paid or native ledger mutations',()=>{
 assert.equal(/\bfetch\(|\/groups\/|\/sites\//.test(source),false);
 assert.equal(/(?:INSERT INTO|UPDATE|DELETE FROM)\s+(?:users|user_roles|auth_sessions_v2|mqa_access_assignments|mqa_hr_personnel|mqa_workplace_paid_approvals|mqa_microsoft_identities|mqa_microsoft_link_audit|mqa_workplace_home_provisioning)\b/i.test(source),false);
});
