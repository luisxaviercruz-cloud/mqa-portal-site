import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {handleWorkplaceApprovalAdmin,handleWorkplaceConnectionCheck,handleWorkplacePilotReadiness} from '../cloudflare/workplace-approval-admin.mjs';
const tid='11111111-1111-4111-8111-111111111111',oid='22222222-2222-4222-8222-222222222222';
const now=Date.parse('2026-12-25T12:00:00Z');
const session={session_id:'session',user_id:'staff'};
const date='2026-12-24 12:00:00';
const end='2026-12-25T13:00:00Z';
const migration=n=>readFileSync(new URL('../database/'+n,import.meta.url),'utf8');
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
 INSERT INTO auth_sessions_v2 VALUES('session','staff','2026-12-25T13:00:00Z',NULL),('password','staff','2026-12-25T13:00:00Z',NULL);
 INSERT INTO roles VALUES('ceo','CEO'),('coo','COO'),('admin','Administrator');
 INSERT INTO user_roles VALUES('requester','ceo'),('reviewer','coo'),('other','admin');
 INSERT INTO auth_sessions_v2 VALUES('session-requester','requester','2026-12-25T13:00:00Z',NULL),('session-reviewer','reviewer','2026-12-25T13:00:00Z',NULL),('session-other','other','2026-12-25T13:00:00Z',NULL);
 INSERT INTO mqa_hr_personnel VALUES('hr1','staff','E','active'),('hr2','other','E','active');
 INSERT INTO mqa_access_positions VALUES('pos','staff','staff',1);
 INSERT INTO mqa_departments VALUES('community_programs',1);
 INSERT INTO mqa_access_assignments VALUES('assignment','staff','pos','community_programs','active',NULL,NULL,'reviewer','${date}','requester');
 INSERT INTO mqa_access_invitations VALUES('invitation','staff','${date}',NULL);
 INSERT INTO mqa_access_requests VALUES('req',NULL,'requester','invite','{"invitation_id":"invitation","position_code":"staff","department":"community_programs"}','approved','reviewer','2026-12-23 11:00:00');
 INSERT INTO mqa_access_audit VALUES('accepted','staff','staff','invitation_accepted','{"invitation_id":"invitation","position_code":"staff"}');
 INSERT INTO mqa_microsoft_identities VALUES('staff','${tid}','${oid}','reviewer','${date}');
 INSERT INTO mqa_microsoft_link_audit VALUES('ms-approval','staff','${tid}','${oid}','reviewer','approved','${date}');`);
 for(const n of ['mqa-workplace-session-identity-STAGING.sql','mqa-sharepoint-workplace-registration.sql','mqa-workplace-paid-scope-approvals-STAGING.sql','mqa-workplace-approval-requests-STAGING.sql'])sqlite.exec(migration(n));
 const db={prepare:sql=>({bind:(...args)=>({first:async()=>sqlite.prepare(sql).get(...args)||null,all:async()=>({results:sqlite.prepare(sql).all(...args)}),run:async()=>({meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}})})}),batch:async statements=>{sqlite.exec('BEGIN');try{const results=[];for(const stmt of statements)results.push(await stmt.run());sqlite.exec('COMMIT');return results}catch(e){sqlite.exec('ROLLBACK');throw e}}};
 const paid=()=>sqlite.prepare("INSERT INTO mqa_workplace_paid_approvals VALUES('paid','staff','hr1','active','paid','requester','reviewer',?,?,NULL)").run(date,date);
 const scope=()=>sqlite.prepare("INSERT INTO mqa_workplace_scope_approvals VALUES('scope','staff','assignment',?,?,'hr','active','read','requester','reviewer',?,?,NULL)").run(tid,oid,date,date);
 const env={DB:db,MS_TENANT_ID:tid};
 return {sqlite,db,env,paid,scope,close:()=>sqlite.close()};
}
const call=async(f,user,route='',body)=>{
 const req=new Request('https://test.invalid/access-api/workplace-admin'+route,{method:body?'POST':'GET',headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
 const r=await handleWorkplaceApprovalAdmin(req,{env:f.env,getSessionUser:async()=>user?{user_id:user,session_id:'session-'+user}:null,getUserRoles:async(_,u)=>({requester:['CEO'],reviewer:['COO'],other:['Administrator'],staff:['employee']}[u]||[])},()=>now);
 return {...await r.json(),status:r.status};
};
const request=(kind='paid_confirm',extra={})=>({subject_user_id:'staff',kind,assignment_id:'assignment',reason:'Verified business access need.',confirmed:true,...extra});
const review=(f,user,id,decision='approved')=>call(f,user,'/decision',{request_id:id,decision,confirmed:true});
const newRequest=async(f,body=request())=>{const r=await call(f,'requester','/requests',body);assert.equal(r.status,201,JSON.stringify(r));return r.request_id};
const approve=async(f,kind,extra={})=>{const id=await newRequest(f,request(kind,extra));const r=await review(f,'reviewer',id);assert.equal(r.status,200,JSON.stringify(r));return id};
const count=(f,t)=>f.sqlite.prepare('SELECT count(*) n FROM '+t).get().n;
test('requires authenticated executive for requests and reviews; admin sees no HR data',async()=>{const f=fixture();try{
 assert.equal((await call(f,null)).status,401);assert.equal((await call(f,'staff')).status,403);
 const admin=await call(f,'other');assert.equal(admin.can_request,false);assert.deepEqual(admin.people,[]);
 assert.equal((await call(f,'other','/requests',request())).status,403);
 const id=await newRequest(f);assert.equal((await review(f,'other',id)).status,403);
}finally{f.close()}});
test('paid employee request is pending until another executive approves; audit and registry only',async()=>{const f=fixture();try{
 const id=await newRequest(f);assert.equal(count(f,'mqa_workplace_paid_approvals'),0);
 assert.equal((await review(f,'requester',id)).status,403);assert.equal((await review(f,'reviewer',id)).status,200);
 assert.equal(f.sqlite.prepare('SELECT status,approved_by FROM mqa_workplace_paid_approvals').get().status,'active');
 assert.equal(f.sqlite.prepare('SELECT approved_by FROM mqa_workplace_paid_approvals').get().approved_by,'reviewer');
 assert.equal(count(f,'mqa_workplace_scope_approvals'),0);assert.equal(count(f,'mqa_access_assignments'),1);
 assert.equal(count(f,'mqa_access_audit'),3);assert.equal((await review(f,'reviewer',id)).status,409);
}finally{f.close()}});
test('scope requires paid approval and exact existing identity and assignment, then can be independently approved',async()=>{const f=fixture();try{
 assert.equal((await call(f,'requester','/requests',request('scope_confirm',{resource_id:'hr'}))).status,409);
 await approve(f,'paid_confirm');
 const r=await call(f,'requester','/requests',request('scope_confirm',{resource_id:'hr',assignment_id:'wrong'}));assert.equal(r.status,409);
 const id=await approve(f,'scope_confirm',{resource_id:'hr'});
 const row=f.sqlite.prepare('SELECT * FROM mqa_workplace_scope_approvals').get();assert.equal(row.id,id);assert.equal(row.tenant_id,tid);assert.equal(row.object_id,oid);assert.equal(row.minimum_permission,'read');
}finally{f.close()}});
test('request cannot approve own access, bypass confirmation or specify arbitrary site',async()=>{const f=fixture();try{
 assert.equal((await call(f,'requester','/requests',request('paid_confirm',{subject_user_id:'requester'}))).status,400);
 assert.equal((await call(f,'requester','/requests',request('paid_confirm',{confirmed:false}))).status,400);
 await approve(f,'paid_confirm');assert.equal((await call(f,'requester','/requests',request('scope_confirm',{resource_id:'https://foreign.invalid'}))).status,409);
}finally{f.close()}});
test('stale HR, assignment and link proof cannot be approved',async()=>{for(const change of ["UPDATE mqa_hr_personnel SET status='inactive'","UPDATE mqa_access_assignments SET status='suspended'","DELETE FROM mqa_microsoft_link_audit"]){const f=fixture();try{
 await approve(f,'paid_confirm');const id=await newRequest(f,request('scope_confirm',{resource_id:'hr'}));f.sqlite.exec(change);
 assert.equal((await review(f,'reviewer',id)).status,409);assert.equal(count(f,'mqa_workplace_scope_approvals'),0);
 assert.equal(f.sqlite.prepare('SELECT status FROM mqa_workplace_approval_requests WHERE id=?').get(id).status,'pending');
}finally{f.close()}}});
test('rejecting a request cannot create a managed approval; duplicate pending request blocked',async()=>{const f=fixture();try{
 const id=await newRequest(f);assert.equal((await call(f,'requester','/requests',request())).status,409);
 assert.equal((await review(f,'reviewer',id,'rejected')).status,200);assert.equal(count(f,'mqa_workplace_paid_approvals'),0);
 assert.equal((await review(f,'reviewer',id)).status,409);
}finally{f.close()}});
test('paid revoke also revokes all scopes, later paid confirmation does not resurrect them',async()=>{const f=fixture();try{
 const paid=await approve(f,'paid_confirm');await approve(f,'scope_confirm',{resource_id:'hr'});await approve(f,'scope_confirm',{resource_id:'executive'});
 await approve(f,'paid_revoke',{target_approval_id:paid});assert.equal(f.sqlite.prepare("SELECT count(*) n FROM mqa_workplace_scope_approvals WHERE status='active'").get().n,0);
 assert.equal(f.sqlite.prepare('SELECT status FROM mqa_workplace_paid_approvals').get().status,'revoked');
 await approve(f,'paid_confirm');assert.equal(f.sqlite.prepare("SELECT count(*) n FROM mqa_workplace_scope_approvals WHERE status='active'").get().n,0);
 const scope=await approve(f,'scope_confirm',{resource_id:'hr'});await approve(f,'scope_revoke',{target_approval_id:scope});
 assert.equal(f.sqlite.prepare("SELECT count(*) n FROM mqa_workplace_scope_approvals WHERE status='active'").get().n,0);
}finally{f.close()}});
test('race at batch commit fails closed and rolls back approval/audit',async()=>{const f=fixture();try{
 const id=await newRequest(f);const original=f.db.batch;f.db.batch=async statements=>{f.sqlite.exec("UPDATE mqa_access_assignments SET status='ended'");return original(statements)};
 assert.equal((await review(f,'reviewer',id)).status,409);assert.equal(count(f,'mqa_workplace_paid_approvals'),0);assert.equal(count(f,'mqa_access_audit'),2);
 assert.equal(f.sqlite.prepare('SELECT status FROM mqa_workplace_approval_requests WHERE id=?').get(id).status,'pending');
}finally{f.close()}});
test('only a verified executive can inspect an eligible employee target and current assignments',async()=>{const f=fixture();try{
 const a=await call(f,'requester','/employee?user_id=staff');assert.equal(a.status,200);assert.equal(a.employee.id,'staff');assert.equal(a.employee.assignments[0].assignment_id,'assignment');
 assert.equal((await call(f,'other','/employee?user_id=staff')).status,403);
 assert.equal((await call(f,'requester','/employee?user_id=requester')).status,403);
 assert.equal((await call(f,'requester','/employee?user_id=staff&role=ceo')).status,400);
}finally{f.close()}});
test('reviewer session revocation or requester executive role removal during commit prevents approval',async()=>{for(const change of ["UPDATE auth_sessions_v2 SET revoked_at='2026-12-25' WHERE id='session-reviewer'","DELETE FROM user_roles WHERE user_id='requester'"]){const f=fixture();try{
 const id=await newRequest(f);const orig=f.db.batch;f.db.batch=async statements=>{f.sqlite.exec(change);return orig(statements)};
 assert.equal((await review(f,'reviewer',id)).status,409);assert.equal(count(f,'mqa_workplace_paid_approvals'),0);assert.equal(count(f,'mqa_access_audit'),2);
}finally{f.close()}}});

const addReviewLedger=f=>f.sqlite.exec(migration('mqa-workplace-home-provisioning-STAGING.sql'));
function recordGrant(f,approval,status='provisioned'){
 const decision=f.sqlite.prepare('SELECT decision_id FROM mqa_workplace_approval_requests WHERE id=?').get(approval).decision_id;
 const receipt=status==='provisioned'?'33333333-3333-4333-8333-333333333333':null;
 f.sqlite.prepare(`INSERT INTO mqa_workplace_home_provisioning(id,user_id,tenant_id,object_id,approval_request_id,approval_decision_id,
 site_group_id,site_principal_id,status,requested_at,updated_at,add_receipt_id,add_confirmed_at)
 VALUES('test-operation','staff',?,?,?,?,?,?,?, ?,?,?,?)`).run(tid,oid,approval,decision,99,99,status,date,date,receipt,receipt?date:null);
}
test('Home access review is GET only, verifies current executive session, and fails closed without ledger',async()=>{const f=fixture();try{
 const path='/home-review';
 assert.equal((await call(f,null,path)).status,401);
 assert.equal((await call(f,'other',path)).status,403);
 assert.equal((await call(f,'staff',path)).status,403);
 assert.equal((await call(f,'requester',path,{})).status,405);
 assert.equal((await call(f,'requester',path+'?user_id=staff')).status,400);
 assert.equal((await call(f,'requester',path)).status,503);
 addReviewLedger(f);
 const empty=await call(f,'requester',path);
 assert.equal(empty.home_review.native_access_verified,false);assert.equal(empty.home_review.total,0);
 f.sqlite.exec("UPDATE auth_sessions_v2 SET revoked_at='2026-12-25' WHERE id='session-requester'");
 assert.equal((await call(f,'requester',path)).status,403);
}finally{f.close()}});
test('Home review distinguishes paid approval from prior provisioning and never returns identifiers or live access proof',async()=>{const f=fixture();try{
 addReviewLedger(f);const a=await approve(f,'paid_confirm');
 let r=await call(f,'requester','/home-review');assert.equal(r.home_review.records[0].state,'paid_approval_recorded');
 recordGrant(f,a);
 const before=f.sqlite.prepare('SELECT total_changes() n').get().n;
 r=await call(f,'reviewer','/home-review');assert.equal(r.status,200);assert.equal(r.home_review.records[0].state,'recorded_provisioned');
 assert.deepEqual(Object.keys(r.home_review.records[0]).sort(),['first_name','last_name','recorded_at','state','user_id']);
 assert.equal(r.home_review.native_access_verified,false);assert.equal(r.home_review.source,'portal_ledger_only');
 assert.equal(f.sqlite.prepare('SELECT total_changes() n').get().n,before);
 assert.ok(!JSON.stringify(r).includes(tid));assert.ok(!JSON.stringify(r).includes(oid));
}finally{f.close()}});
test('Home review prioritizes unresolved or changed conditions even after HR/account deactivation',async()=>{const f=fixture();try{
 addReviewLedger(f);const a=await approve(f,'paid_confirm');recordGrant(f,a);
 f.sqlite.exec("UPDATE users SET status='inactive' WHERE id='staff'; UPDATE mqa_hr_personnel SET status='inactive'");
 let r=await call(f,'requester','/home-review');assert.equal(r.home_review.records[0].state,'recorded_conditions_changed');
 for(const state of ['pending_add','manual_review']){
  f.sqlite.prepare("UPDATE mqa_workplace_home_provisioning SET status=?").run(state);
  r=await call(f,'requester','/home-review');assert.equal(r.home_review.records[0].state,state);
 }
 assert.equal(r.home_review.total,1);
}finally{f.close()}});
test('Home review detects changed identity, ended assignment and explicit paid revocation without treating them as native removal',async()=>{for(const sql of [
 "UPDATE mqa_microsoft_identities SET object_id='44444444-4444-4444-8444-444444444444'",
 "UPDATE mqa_access_assignments SET status='ended'",
 "UPDATE mqa_workplace_paid_approvals SET status='revoked'"
 ]){const f=fixture();try{
 addReviewLedger(f);const a=await approve(f,'paid_confirm');recordGrant(f,a);f.sqlite.exec(sql);
 const r=await call(f,'requester','/home-review');assert.equal(r.home_review.records[0].state,'recorded_conditions_changed');assert.equal(r.home_review.native_access_verified,false);
 }finally{f.close()}}});
test('Home review returns bounded records and does not hide pending reconciliation behind eligible people',async()=>{const f=fixture();try{
 addReviewLedger(f);const a=await approve(f,'paid_confirm');recordGrant(f,a,'manual_review');
 for(let i=0;i<105;i++){
  const user='synthetic-'+i,hr='hr-'+i;
  f.sqlite.prepare("INSERT INTO users VALUES(?,'active',1,'Synthetic',?)").run(user,user);
  f.sqlite.prepare("INSERT INTO mqa_hr_personnel VALUES(?,?,'E','active')").run(hr,user);
  f.sqlite.prepare("INSERT INTO mqa_workplace_paid_approvals VALUES(?,?,?,'active','paid','requester','reviewer',?,?,NULL)").run('paid-'+i,user,hr,date,date);
 }
 const r=await call(f,'requester','/home-review');assert.equal(r.home_review.total,106);assert.equal(r.home_review.records.length,100);
 assert.equal(r.home_review.records[0].state,'manual_review');assert.equal(r.home_review.records[0].user_id,'staff');
}finally{f.close()}});
test('Home review distinguishes pending removal, recorded revocation and new paid approval',async()=>{const f=fixture();try{
 addReviewLedger(f);const paid=await approve(f,'paid_confirm');recordGrant(f,paid);
 const revoked=await approve(f,'paid_revoke',{target_approval_id:paid});
 f.sqlite.prepare("UPDATE mqa_workplace_home_provisioning SET status='pending_remove',revoke_request_id=?").run(revoked);
 let r=await call(f,'requester','/home-review');assert.equal(r.home_review.records[0].state,'pending_remove');
 f.sqlite.prepare("UPDATE mqa_workplace_home_provisioning SET status='revoked',remove_confirmed_at=?").run(date);
 r=await call(f,'requester','/home-review');assert.equal(r.home_review.records[0].state,'recorded_revoked');
 await approve(f,'paid_confirm');
 r=await call(f,'requester','/home-review');assert.equal(r.home_review.records[0].state,'paid_approval_recorded');assert.equal(r.home_review.total,1);
}finally{f.close()}});

const diagnosticPath='/access-api/workplace-admin/connection-check';
const connectionProof={read_only_verified:true,owner_only_membership:true,self_join_disabled:true,home_page_path:'/SitePages/Home.aspx',read_high:'176',read_low:'138612833',tenant_id:tid,app_id:oid,private_key:'not-a-real-key',token:'not-a-real-token'};
async function diagnostic(f,user,{method='GET',query='',probe=async()=>connectionProof}={}){
 const req=new Request('https://test.invalid'+diagnosticPath+query,{method});
 const res=await handleWorkplaceConnectionCheck(req,{env:f.env,getSessionUser:async()=>user?{user_id:user,session_id:'session-'+user}:null,
 getUserRoles:async(_,u)=>({requester:['CEO'],reviewer:['COO'],other:['Administrator'],staff:['employee']}[u]||[]),probe},()=>now);
 return {status:res.status,cache:res.headers.get('Cache-Control'),data:await res.json()};
}
const enableDiagnostic=f=>{f.env.MQA_WORKPLACE_CONNECTION_CHECK_ENABLED='true'};
test('worker connection diagnostic default-off, exact GET only, no employee flags accepted',async()=>{const f=fixture();try{
 let calls=0;const probe=async()=>{calls++;return connectionProof};
 assert.equal((await diagnostic(f,'requester',{probe})).status,404);enableDiagnostic(f);
 assert.equal((await diagnostic(f,'requester',{probe,method:'POST'})).status,405);
 assert.equal((await diagnostic(f,'requester',{probe,query:'?site=other'})).status,400);
 for(const flag of ['MQA_WORKPLACE_STAGE_ENABLED','MQA_WORKPLACE_NATIVE_READ_ENABLED','MQA_WORKPLACE_HOME_PILOT_WRITE_ENABLED']){
  f.env[flag]='true';assert.equal((await diagnostic(f,'requester',{probe})).status,409);delete f.env[flag];
 }
 assert.equal(calls,0);
}finally{f.close()}});
test('worker diagnostic requires live executive authority before contacting Microsoft',async()=>{const f=fixture();try{
 enableDiagnostic(f);let calls=0;const probe=async()=>{calls++;return connectionProof};
 assert.equal((await diagnostic(f,null,{probe})).status,401);
 assert.equal((await diagnostic(f,'staff',{probe})).status,403);
 assert.equal((await diagnostic(f,'other',{probe})).status,403);
 f.sqlite.exec("UPDATE auth_sessions_v2 SET revoked_at='2026-12-25' WHERE id='session-requester'");
 assert.equal((await diagnostic(f,'requester',{probe})).status,403);assert.equal(calls,0);
}finally{f.close()}});
test('worker diagnostic verifies from Worker without staged tables; whitelist response, no database writes',async()=>{const f=fixture();try{
 enableDiagnostic(f);
 f.sqlite.exec("DROP TABLE mqa_workplace_approval_requests; DROP TABLE mqa_workplace_scope_approvals; DROP TABLE mqa_workplace_paid_approvals");
 const before=f.sqlite.prepare('SELECT total_changes() n').get().n;
 let calls=0;const r=await diagnostic(f,'requester',{probe:async env=>{assert.equal(env,f.env);calls++;return connectionProof}});
 assert.equal(r.status,200);assert.equal(calls,1);assert.equal(r.cache,'private, no-store');
 assert.deepEqual(r.data.connection_check,{source:'worker_native_metadata',verified:true,employee_access_enabled:false,home_page_path:'/SitePages/Home.aspx',read_high:'176',read_low:'138612833',observed_at:new Date(now).toISOString()});
 assert.ok(!JSON.stringify(r).includes('not-a-real'));assert.ok(!JSON.stringify(r).includes(tid));
 assert.equal(f.sqlite.prepare('SELECT total_changes() n').get().n,before);
}finally{f.close()}});
test('worker diagnostic suppresses raw errors and unverified metadata',async()=>{const f=fixture();try{
 enableDiagnostic(f);
 for(const probe of [async()=>{throw Error('SECRET RAW PROVIDER RESPONSE')},async()=>({...connectionProof,read_only_verified:false}),async()=>({...connectionProof,home_page_path:'https://other.invalid/'}),async()=>({...connectionProof,read_high:'secret'})]){
  const r=await diagnostic(f,'requester',{probe});assert.equal(r.status,503);
  assert.ok(!r.data.connection_check&&!JSON.stringify(r).includes('SECRET RAW'));
 }
}finally{f.close()}});
test('worker diagnostic does not release result when executive session or flags change during request',async()=>{for(const change of [f=>f.sqlite.exec("UPDATE auth_sessions_v2 SET revoked_at='2026-12-25' WHERE id='session-requester'"),f=>{f.env.MQA_WORKPLACE_STAGE_ENABLED='true'}]){
 const f=fixture();try{enableDiagnostic(f);const r=await diagnostic(f,'requester',{probe:async()=>{change(f);return connectionProof}});assert.ok([403,409].includes(r.status));assert.equal(r.data.connection_check,undefined);}finally{f.close()}
}});

const readinessPath='/access-api/workplace-admin/pilot-readiness';
async function readiness(f,user,{method='GET',query='',sessionId,afterAuthority}={}){
 const req=new Request('https://test.invalid'+readinessPath+query,{method});
 const res=await handleWorkplacePilotReadiness(req,{env:f.env,
  getSessionUser:async()=>user?{user_id:user,session_id:sessionId??'session-'+user}:null,
  getUserRoles:async(_,u)=>{afterAuthority?.();return ({requester:['CEO'],reviewer:['COO'],other:['Administrator'],staff:['employee']}[u]||[])}},()=>now);
 return {status:res.status,cache:res.headers.get('Cache-Control'),data:await res.json()};
}
function enableReadiness(f){f.sqlite.exec(migration('mqa-workplace-home-provisioning-STAGING.sql'));f.env.MQA_WORKPLACE_PILOT_READINESS_ENABLED='true'}
test('pilot readiness default-off, exact fixed GET, rejects all enabling flags',async()=>{const f=fixture();try{
 assert.equal((await readiness(f,'requester')).status,404);enableReadiness(f);
 assert.equal((await readiness(f,'requester',{method:'POST'})).status,405);
 assert.equal((await readiness(f,'requester',{query:'?user_id=staff'})).status,400);
 for(const flag of ['MQA_WORKPLACE_STAGE_ENABLED','MQA_WORKPLACE_NATIVE_READ_ENABLED','MQA_WORKPLACE_HOME_PILOT_WRITE_ENABLED']){
  f.env[flag]='true';assert.equal((await readiness(f,'requester')).status,409);delete f.env[flag];
 }
}finally{f.close()}});
test('pilot readiness is executive only, with active session tied to same account',async()=>{const f=fixture();try{
 enableReadiness(f);
 assert.equal((await readiness(f,null)).status,401);
 for(const user of ['staff','other'])assert.equal((await readiness(f,user)).status,403);
 assert.equal((await readiness(f,'requester',{sessionId:'session-reviewer'})).status,403);
 f.sqlite.exec("UPDATE auth_sessions_v2 SET revoked_at='2026-12-25' WHERE id='session-requester'");
 assert.equal((await readiness(f,'requester')).status,403);
}finally{f.close()}});
test('pilot readiness checks only the signed-in executive and never confirms or changes employee permissions',async()=>{const f=fixture();try{
 enableReadiness(f);f.paid();const before=f.sqlite.prepare('SELECT total_changes() n').get().n;
 const r=await readiness(f,'requester');
 assert.equal(r.status,200);assert.equal(r.cache,'private, no-store');
 assert.deepEqual(r.data.pilot_readiness,{scope:'signed_in_executive_only',account_verified:true,home_registration_disabled:true,employee_automation_off:true,
  hr_record_present:false,approved_assignment_present:false,approved_link_present:false,current_paid_approval_present:false,
  pending_request_present:false,managed_home_record_present:false,employee_access_verified:false,pilot_write_allowed:false,
  requires_separate_nonadmin_test:true,observed_at:new Date(now).toISOString()});
 assert.ok(!JSON.stringify(r).includes(tid));assert.ok(!JSON.stringify(r).includes('requester'));
 assert.equal(f.sqlite.prepare('SELECT total_changes() n').get().n,before);
}finally{f.close()}});
test('pilot readiness refuses changed Home configuration or missing ledger without leaking errors',async()=>{const f=fixture();try{
 enableReadiness(f);
 f.sqlite.exec("UPDATE mqa_workplace_resources SET enabled=1");
 assert.equal((await readiness(f,'requester')).status,409);
 f.sqlite.exec("UPDATE mqa_workplace_resources SET enabled=0,url='https://other.invalid/'");
 assert.equal((await readiness(f,'requester')).status,409);
 f.sqlite.exec("UPDATE mqa_workplace_resources SET url='https://mcultural.sharepoint.com/'; DROP TABLE mqa_workplace_home_provisioning");
 const r=await readiness(f,'requester');assert.equal(r.status,503);assert.equal(r.data.pilot_readiness,undefined);
}finally{f.close()}});
test('even a fully documented executive is not treated as an ordinary employee permission test',async()=>{const f=fixture();try{
 enableReadiness(f);f.paid();
 f.sqlite.exec("INSERT INTO mqa_access_positions(id,code,category,active) VALUES('founder','founder_ceo','executive',1); INSERT INTO mqa_access_assignments(id,user_id,position_id,status,approved_by,approved_at,created_by) VALUES('founder-assignment','staff','founder','active','reviewer','2026-12-24 12:00:00','requester')");
 const r=await readiness(f,'staff',{sessionId:'session'});
 assert.equal(r.status,200);const p=r.data.pilot_readiness;
 for(const k of ['hr_record_present','approved_assignment_present','approved_link_present','current_paid_approval_present','requires_separate_nonadmin_test'])assert.equal(p[k],true,k);
 assert.equal(p.employee_access_verified,false);assert.equal(p.pilot_write_allowed,false);
}finally{f.close()}});
