import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {handleWorkplaceApprovalAdmin} from '../cloudflare/workplace-approval-admin.mjs';
import {bindLiveMicrosoftSession} from '../cloudflare/workplace-live-schema.mjs';
import {HOME_SITE} from '../cloudflare/workplace-membership-plan.mjs';
import {configuredHomeConnector,createConfiguredHomeProof,executeHomePilotGrant,executeHomePilotRevoke,readManagedHomeEntitlement} from '../cloudflare/workplace-home-provisioning.mjs';
import {generateKeyPairSync} from 'node:crypto';
const tid='11111111-1111-4111-8111-111111111111',oid='22222222-2222-4222-8222-222222222222';
const now=Date.parse('2026-12-25T12:00:00Z');
const session={session_id:'session',user_id:'staff'};
const date='2026-12-24 12:00:00';
const end='2026-12-25T13:00:00Z';
test('runtime wiring permits only the actually approved tenant/app/group/owner/read role and defaults writes off',()=>{
 const approved={tenant_id:tid,app_id:'55555555-5555-4555-8555-555555555555',group_id:77,owner_id:9,read_role_id:1073741826};
 const pem=generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({type:'pkcs8',format:'pem'}).toString();
 const env={MQA_WORKPLACE_NATIVE_READ_ENABLED:'true',MQA_WORKPLACE_APPROVED_HOME_CONFIG:JSON.stringify(approved),MS_TENANT_ID:approved.tenant_id,
  MS_CLIENT_ID:'33333333-3333-4333-8333-333333333333',MQA_WORKPLACE_SPO_TENANT_ID:approved.tenant_id,
  MQA_WORKPLACE_SPO_APP_ID:approved.app_id,MQA_WORKPLACE_HOME_GROUP_ID:'77',MQA_WORKPLACE_HOME_GROUP_OWNER_ID:'9',
  MQA_WORKPLACE_HOME_READ_ROLE_ID:'1073741826',MQA_WORKPLACE_HOME_READ_HIGH:'176',MQA_WORKPLACE_HOME_READ_LOW:'138612833',
  MQA_WORKPLACE_SPO_AAD_ISSUER:'synthetic',MQA_WORKPLACE_HOME_PAGE_PATH:'/SitePages/Home.aspx',MQA_WORKPLACE_HOME_GROUP_REVIEWED:'true',
  MQA_WORKPLACE_SPO_CERT_SHA256:'A'.repeat(43),MQA_WORKPLACE_SPO_PRIVATE_KEY_PEM:pem};
 let calls=0;const opts={fetcher:()=>{calls++;throw Error('not permitted');}};
 assert.equal(configuredHomeConnector(env,opts)?.config.write_enabled,false);
 for(const override of [{MQA_WORKPLACE_NATIVE_READ_ENABLED:'false'},{MQA_WORKPLACE_HOME_GROUP_ID:'4'},
  {MQA_WORKPLACE_HOME_GROUP_OWNER_ID:'3'},{MQA_WORKPLACE_HOME_READ_ROLE_ID:'1073741827'},
  {MQA_WORKPLACE_SPO_TENANT_ID:oid,MS_TENANT_ID:oid},{MQA_WORKPLACE_SPO_APP_ID:'44444444-4444-4444-8444-444444444444'},
  {MS_CLIENT_ID:approved.app_id},{MQA_WORKPLACE_HOME_GROUP_REVIEWED:'false'},{MQA_WORKPLACE_APPROVED_HOME_CONFIG:'{}'},{MQA_WORKPLACE_APPROVED_HOME_CONFIG:JSON.stringify({...approved,group_id:4})}]){
  assert.equal(configuredHomeConnector({...env,...override},opts),null);
 }
 assert.equal(calls,0);
});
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
 for(const n of ['mqa-workplace-session-identity-STAGING.sql','mqa-sharepoint-workplace-registration.sql','mqa-workplace-paid-scope-approvals-STAGING.sql','mqa-workplace-approval-requests-STAGING.sql','mqa-workplace-home-provisioning-STAGING.sql'])sqlite.exec(migration(n));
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
const validSession={...session,verified:true,active:true};
const receipt='44444444-4444-4444-8444-444444444444',removal='55555555-5555-4555-8555-555555555555';
function makeConnector({present=false,ambiguous=false,onChange}={}){
 let member=present;const ops=[];
 const config={...HOME_SITE,tenant_id:tid,enabled:true,connector_ready:true,group_id:12,write_enabled:true};
 const native={
  inspectGroup:async()=>({...config,integration_dedicated:true,read_only_verified:true,owner_only_membership:true,self_join_disabled:true,observed_at:new Date(now).toISOString()}),
  membership:async target=>({...target,present:member,verified:true,observed_at:new Date(now).toISOString()}),
  effectiveRead:async()=>member,
  change:async(target,action)=>{ops.push({target,action});member=action==='add';await onChange?.();if(ambiguous)throw Error('uncertain');return {verified:true,action,present:member,request_id:action==='add'?receipt:removal};}
 };
 return {config,native,ops,present:()=>member};
}
async function setup(f){
 const paidId=await approve(f,'paid_confirm');
 assert.equal(await bindLiveMicrosoftSession({env:f.env,session,identity:{tenant_id:tid,object_id:oid,expires_at:end},now}),true);
 f.sqlite.exec("UPDATE mqa_workplace_resources SET enabled=1");
 Object.assign(f.env,{MQA_WORKPLACE_HOME_PILOT_WRITE_ENABLED:'true',MQA_WORKPLACE_HOME_PILOT_USER_ID:'staff',MQA_WORKPLACE_HOME_PILOT_PRINCIPAL_ID:'44'});
 return paidId;
}
const grant=(f,connector,s=validSession)=>executeHomePilotGrant({env:f.env,session:s,connector,clock:()=>now});
const ledger=f=>f.sqlite.prepare('SELECT * FROM mqa_workplace_home_provisioning').get();
const entitlement=f=>readManagedHomeEntitlement(f.db,{userId:'staff',groupId:12,tenantId:tid});
const ownership=async t=>({verified:true,provisioning_id:t.provisioning_id,receipt_id:t.exact_write_receipt_id,principal_id:t.principal_id,group_id:t.group_id,object_id:t.object_id,observed_at:new Date(now).toISOString()});
test('migration is empty, idempotent, disabled read flag causes no network calls',()=>{const f=fixture();try{
 f.sqlite.exec(migration('mqa-workplace-home-provisioning-STAGING.sql'));
 assert.equal(count(f,'mqa_workplace_home_provisioning'),0);
 assert.equal(createConfiguredHomeProof(f.env,{fetcher:()=>{throw Error('network forbidden')}}),null);
}finally{f.close()}});
test('no access without exact pilot, current approved role/paid record and verified Microsoft session',async()=>{const f=fixture();try{
 const c=makeConnector();assert.equal((await grant(f,c)).status,'hold');await setup(f);
 assert.equal((await grant(f,c,{...validSession,session_id:'password'})).status,'hold');
 assert.equal((await grant(f,c,{...validSession,user_id:'other'})).status,'hold');
 f.sqlite.exec("UPDATE mqa_hr_personnel SET status='inactive' WHERE id='hr1'");
 assert.equal((await grant(f,c)).status,'hold');assert.equal(c.ops.length,0);
}finally{f.close()}});
test('exact managed pilot grant writes a durable verified receipt and is idempotent',async()=>{const f=fixture();try{
 await setup(f);const c=makeConnector();
 const r=await grant(f,c);assert.equal(r.status,'provisioned',JSON.stringify(r));
 assert.equal(c.ops.length,1);assert.equal(ledger(f).status,'provisioned');
 assert.equal((await entitlement(f)).exact_write_receipt_id,receipt);
 assert.equal((await grant(f,c)).status,'manual_review');assert.equal(c.ops.length,1);
}finally{f.close()}});
test('pre-existing membership remains independent and is not adopted or re-granted',async()=>{const f=fixture();try{
 await setup(f);const c=makeConnector({present:true});
 assert.equal((await grant(f,c)).status,'preserve');assert.equal(c.ops.length,0);assert.equal(count(f,'mqa_workplace_home_provisioning'),0);
}finally{f.close()}});
test('uncertain write is quarantined, blocks second attempt and never presents access proof',async()=>{const f=fixture();try{
 await setup(f);const c=makeConnector({ambiguous:true});
 assert.equal((await grant(f,c)).status,'manual_review');assert.equal(ledger(f).status,'manual_review');assert.equal(c.ops.length,1);
 assert.equal(await entitlement(f),null);assert.equal((await grant(f,c)).status,'manual_review');assert.equal(c.ops.length,1);
}finally{f.close()}});
test('approval changing during native call forces manual reconciliation and retains receipt',async()=>{const f=fixture();try{
 await setup(f);const c=makeConnector({onChange:()=>f.sqlite.exec("UPDATE mqa_hr_personnel SET status='inactive' WHERE id='hr1'")});
 assert.equal((await grant(f,c)).status,'manual_review');assert.equal(ledger(f).status,'manual_review');assert.equal(ledger(f).add_receipt_id,receipt);assert.equal(await entitlement(f),null);
}finally{f.close()}});
test('journal audit required, paid approval alone cannot provision',async()=>{const f=fixture();try{
 await setup(f);const c=makeConnector();f.sqlite.exec("DELETE FROM mqa_access_audit WHERE action='workplace_request_approved'");
 assert.equal((await grant(f,c)).status,'hold');assert.equal(c.ops.length,0);
}finally{f.close()}});
test('approved revocation immediately hides entitlement; without independent ownership proof no Microsoft remove',async()=>{const f=fixture();try{
 const paidId=await setup(f);const c=makeConnector();assert.equal((await grant(f,c)).status,'provisioned');
 const rq=await approve(f,'paid_revoke',{target_approval_id:paidId});
 assert.equal(await entitlement(f),null);
 const r=await executeHomePilotRevoke({env:f.env,userId:'staff',requestId:rq,connector:c,clock:()=>now});
 assert.equal(r.status,'manual-review',JSON.stringify(r));assert.equal(c.ops.length,1);assert.equal(c.present(),true);
}finally{f.close()}});
test('only exact independently evidenced managed revocation removes the dedicated membership',async()=>{const f=fixture();try{
 const paidId=await setup(f),c=makeConnector();assert.equal((await grant(f,c)).status,'provisioned');const rq=await approve(f,'paid_revoke',{target_approval_id:paidId});
 const r=await executeHomePilotRevoke({env:f.env,userId:'staff',requestId:rq,connector:c,verifyOwnership:ownership,clock:()=>now});
 assert.equal(r.status,'revoked',JSON.stringify(r));assert.equal(c.present(),false);
 assert.deepEqual(c.ops.map(x=>x.action),['add','remove']);assert.equal(ledger(f).remove_receipt_id,removal);
 assert.equal(ledger(f).status,'revoked');assert.equal(await entitlement(f),null);
}finally{f.close()}});


test('isolated test identity does not become a paid employee or receive a native grant just because it is the designated pilot',async()=>{const f=fixture();try{
 await setup(f);const c=makeConnector();
 const pilotObject='33333333-3333-4333-8333-333333333333';
 f.sqlite.exec("INSERT INTO users VALUES('pilot','active',1,'Workplace','Test Only'); INSERT INTO auth_sessions_v2 VALUES('pilot-session','pilot','2026-12-25T13:00:00Z',NULL);");
 f.sqlite.prepare("INSERT INTO mqa_microsoft_identities VALUES('pilot',?,?,'reviewer',?)").run(tid,pilotObject,date);
 f.sqlite.prepare("INSERT INTO mqa_microsoft_link_audit VALUES('pilot-link','pilot',?,?,'reviewer','approved',?)").run(tid,pilotObject,date);
 const pilotSession={user_id:'pilot',session_id:'pilot-session'};
 assert.equal(await bindLiveMicrosoftSession({env:f.env,session:pilotSession,identity:{tenant_id:tid,object_id:pilotObject,expires_at:end},now}),true);
 f.env.MQA_WORKPLACE_HOME_PILOT_USER_ID='pilot';
 f.env.MQA_WORKPLACE_HOME_PILOT_PRINCIPAL_ID='45';
 const before=f.sqlite.prepare('SELECT total_changes() n').get().n;
 const result=await grant(f,c,{...pilotSession,verified:true,active:true});
 assert.equal(result.status,'hold');
 assert.equal(c.ops.length,0);
 assert.equal(count(f,'mqa_workplace_home_provisioning'),0);
 assert.equal(f.sqlite.prepare("SELECT count(*) n FROM mqa_hr_personnel WHERE user_id='pilot'").get().n,0);
 assert.equal(f.sqlite.prepare("SELECT count(*) n FROM mqa_workplace_paid_approvals WHERE user_id='pilot'").get().n,0);
 assert.equal(f.sqlite.prepare('SELECT total_changes() n').get().n,before);
}finally{f.close()}});

import {handleWorkplaceLifecyclePreview} from '../cloudflare/workplace-approval-admin.mjs';
const previewOn=f=>{
 f.env.MQA_WORKPLACE_LIFECYCLE_PREVIEW_ENABLED='true';
 f.env.MQA_WORKPLACE_HOME_PILOT_WRITE_ENABLED='false';
 f.sqlite.exec("UPDATE mqa_workplace_resources SET enabled=0");
};
const preview=async(f,user='requester',method='GET',query='')=>{
 const r=await handleWorkplaceLifecyclePreview(new Request('https://test.invalid/access-api/workplace-admin/lifecycle-preview'+query,{method}),{
  env:f.env,getSessionUser:async()=>user?{user_id:user,session_id:'session-'+user}:null,getUserRoles:async(_,u)=>({requester:['CEO'],reviewer:['COO'],other:['Administrator'],staff:['employee']}[u]||[])
 },()=>now);
 return {status:r.status,...await r.json()};
};
const assertPreview=async(f,state,total=1)=>{
 const before=f.sqlite.prepare('SELECT total_changes() n').get().n;
 const result=await preview(f);
 assert.equal(result.status,200,JSON.stringify(result));
 const report=result.lifecycle_preview;
 assert.equal(report.total,total);assert.equal(report.counts[state],total);
 assert.equal(report.native_access_verified,false);assert.equal(report.automatic_writes_enabled,false);
 assert.equal(f.sqlite.prepare('SELECT total_changes() n').get().n,before);
 assert.ok(!JSON.stringify(report).includes(tid));assert.ok(!JSON.stringify(report).includes(oid));
 return report;
};
test('lifecycle preview is disabled by default and limited to current independent executive sessions',async()=>{const f=fixture();try{
 assert.equal((await preview(f)).status,404);
 previewOn(f);
 assert.equal((await preview(f,null)).status,401);
 assert.equal((await preview(f,'other')).status,403);
 assert.equal((await preview(f,'staff')).status,403);
 assert.equal((await preview(f,'requester','POST')).status,405);
 assert.equal((await preview(f,'requester','GET','?user_id=staff')).status,400);
 await assertPreview(f,'no_current_approval',0);
 f.sqlite.exec("UPDATE auth_sessions_v2 SET revoked_at='2026-12-25T11:00:00Z' WHERE id='session-requester'");
 assert.equal((await preview(f)).status,403);
}finally{f.close()}});
test('lifecycle preview cannot run with active registration, employee flags or missing migration',async()=>{const f=fixture();try{
 previewOn(f);
 for(const k of ['MQA_WORKPLACE_STAGE_ENABLED','MQA_WORKPLACE_NATIVE_READ_ENABLED','MQA_WORKPLACE_HOME_PILOT_WRITE_ENABLED']){
  f.env[k]='true';assert.equal((await preview(f)).status,404);f.env[k]='false';
 }
 f.sqlite.exec("UPDATE mqa_workplace_resources SET enabled=1");
 assert.equal((await preview(f)).status,503);
 f.sqlite.exec("UPDATE mqa_workplace_resources SET enabled=0; DROP TABLE mqa_workplace_home_provisioning");
 assert.equal((await preview(f)).status,503);
}finally{f.close()}});
test('lifecycle preview distinguishes pending executive approval, current candidate and missing identity; no remote access',async()=>{const f=fixture();try{
 previewOn(f);
 const id=await newRequest(f);
 await assertPreview(f,'awaiting_paid_approval');
 assert.equal((await review(f,'reviewer',id)).status,200);
 await assertPreview(f,'grant_candidate_check_native');
 f.sqlite.exec("DELETE FROM mqa_microsoft_link_audit");
 await assertPreview(f,'identity_review');
 f.sqlite.exec("UPDATE mqa_hr_personnel SET status='inactive' WHERE id='hr1'");
 await assertPreview(f,'approval_or_role_review');
}finally{f.close()}});
test('lifecycle preview refuses missing or duplicate approved decision audit and altered department',async()=>{const f=fixture();try{
 await approve(f,'paid_confirm');previewOn(f);
 await assertPreview(f,'grant_candidate_check_native');
 f.sqlite.exec("INSERT INTO mqa_access_audit SELECT 'duplicate',actor_user_id,subject_user_id,action,details_json FROM mqa_access_audit WHERE action='workplace_request_approved'");
 await assertPreview(f,'approval_or_role_review');
 f.sqlite.exec("DELETE FROM mqa_access_audit WHERE id='duplicate'; UPDATE mqa_access_assignments SET department_id=NULL WHERE id='assignment'");
 await assertPreview(f,'approval_or_role_review');
}finally{f.close()}});
test('lifecycle preview prioritizes pending removal, changed eligibility and explicit revocation without removing anything',async()=>{const f=fixture();try{
 const id=await setup(f),c=makeConnector();assert.equal((await grant(f,c)).status,'provisioned');previewOn(f);
 await assertPreview(f,'recorded_managed_check_native');
 f.sqlite.exec("UPDATE mqa_access_assignments SET ends_at='2026-12-25T11:59:00Z' WHERE id='assignment'");
 await assertPreview(f,'eligibility_changed_review');
 f.sqlite.exec("UPDATE mqa_access_assignments SET ends_at=NULL WHERE id='assignment'");
 const rq=await newRequest(f,request('paid_revoke',{target_approval_id:id}));
 await assertPreview(f,'pending_revocation_review');
 assert.equal((await review(f,'reviewer',rq)).status,200);
 await assertPreview(f,'removal_provenance_required');
 assert.deepEqual(c.ops.map(x=>x.action),['add']);assert.equal(c.present(),true);
 f.sqlite.exec("DELETE FROM mqa_access_audit WHERE action='workplace_request_approved' AND json_extract(details_json,'$.kind')='paid_revoke'");
 await assertPreview(f,'eligibility_changed_review');
}finally{f.close()}});
test('lifecycle preview quarantines uncertain native operations and never proposes retry',async()=>{const f=fixture();try{
 await setup(f);const c=makeConnector({ambiguous:true});assert.equal((await grant(f,c)).status,'manual_review');previewOn(f);
 await assertPreview(f,'manual_review');
 f.sqlite.exec("UPDATE mqa_workplace_home_provisioning SET status='pending_add'");
 await assertPreview(f,'pending_write_review');assert.equal(c.ops.length,1);
}finally{f.close()}});
test('lifecycle preview recognizes removed record and never treats it as permission proof',async()=>{const f=fixture();try{
 const paidId=await setup(f),c=makeConnector();assert.equal((await grant(f,c)).status,'provisioned');const rq=await approve(f,'paid_revoke',{target_approval_id:paidId});
 assert.equal((await executeHomePilotRevoke({env:f.env,userId:'staff',requestId:rq,connector:c,verifyOwnership:ownership,clock:()=>now})).status,'revoked');
 previewOn(f);await assertPreview(f,'recorded_revoked');assert.equal(c.ops.length,2);
}finally{f.close()}});
