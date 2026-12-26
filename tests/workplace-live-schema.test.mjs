import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {findApprovedMicrosoftLink,getLiveApprovedEmployment,getLiveApprovedAssignments,getLiveApprovedWorkspaceScopes,createLiveWorkplaceServices,bindLiveMicrosoftSession} from '../cloudflare/workplace-live-schema.mjs';
import {handleWorkplaceNavigation} from '../cloudflare/workplace-navigation-policy.mjs';
import {eligiblePaidEmployee} from '../cloudflare/workplace-access-policy.mjs';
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
 CREATE TABLE users(id TEXT PRIMARY KEY,status TEXT NOT NULL,email_verified INTEGER NOT NULL);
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
 INSERT INTO users VALUES('staff','active',1),('reviewer','active',1),('requester','active',1),('other','active',1);
 INSERT INTO auth_sessions_v2 VALUES('session','staff','2026-12-25T13:00:00Z',NULL),('password','staff','2026-12-25T13:00:00Z',NULL);
 INSERT INTO mqa_hr_personnel VALUES('hr1','staff','E','active'),('hr2','other','E','active');
 INSERT INTO mqa_access_positions VALUES('pos','staff','staff',1);
 INSERT INTO mqa_departments VALUES('community_programs',1);
 INSERT INTO mqa_access_assignments VALUES('assignment','staff','pos','community_programs','active',NULL,NULL,'reviewer','${date}','requester');
 INSERT INTO mqa_access_invitations VALUES('invitation','staff','${date}',NULL);
 INSERT INTO mqa_access_requests VALUES('req',NULL,'requester','invite','{"invitation_id":"invitation","position_code":"staff","department":"community_programs"}','approved','reviewer','2026-12-23 11:00:00');
 INSERT INTO mqa_access_audit VALUES('accepted','staff','staff','invitation_accepted','{"invitation_id":"invitation","position_code":"staff"}');
 INSERT INTO mqa_microsoft_identities VALUES('staff','${tid}','${oid}','reviewer','${date}');
 INSERT INTO mqa_microsoft_link_audit VALUES('ms-approval','staff','${tid}','${oid}','reviewer','approved','${date}');`);
 for(const n of ['mqa-workplace-session-identity-STAGING.sql','mqa-sharepoint-workplace-registration.sql','mqa-workplace-paid-scope-approvals-STAGING.sql'])sqlite.exec(migration(n));
 const db={prepare:sql=>({bind:(...args)=>({first:async()=>sqlite.prepare(sql).get(...args)||null,all:async()=>({results:sqlite.prepare(sql).all(...args)}),run:async()=>({meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}})})})};
 const paid=()=>sqlite.prepare("INSERT INTO mqa_workplace_paid_approvals VALUES('paid','staff','hr1','active','paid','requester','reviewer',?,?,NULL)").run(date,date);
 const scope=()=>sqlite.prepare("INSERT INTO mqa_workplace_scope_approvals VALUES('scope','staff','assignment',?,?,'hr','active','read','requester','reviewer',?,?,NULL)").run(tid,oid,date,date);
 const env={DB:db,MS_TENANT_ID:tid};
 return {sqlite,db,env,paid,scope,close:()=>sqlite.close()};
}
test('inspected schema migration idempotent and empty, with original HR and assignments intact',()=>{
 const f=fixture();try{f.sqlite.exec(migration('mqa-workplace-paid-scope-approvals-STAGING.sql'));assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM mqa_workplace_paid_approvals').get().n,0);assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM mqa_workplace_scope_approvals').get().n,0);assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM mqa_access_assignments').get().n,1);}finally{f.close()}
});
test('employee classification alone never proves paid employment; separately approved active HR record qualifies',async()=>{
 const f=fixture();try{assert.equal(await getLiveApprovedEmployment(f.db,'staff'),null);f.paid();const paid=await getLiveApprovedEmployment(f.db,'staff');assert.equal(paid.pay_class,'paid');const assignments=await getLiveApprovedAssignments(f.db,'staff');assert.equal(assignments.length,1);assert.equal(assignments[0].starts_at,date);assert.equal(eligiblePaidEmployee({userId:'staff',employment:paid,assignments,now}),true);}finally{f.close()}
});
test('existing paid approval ceases when HR becomes inactive or reclassified volunteer',async()=>{
 const f=fixture();try{f.paid();for(const [status,classification] of [['inactive','E'],['active','V'],['onboarding','E']]){f.sqlite.prepare('UPDATE mqa_hr_personnel SET status=?,current_classification=? WHERE id=?').run(status,classification,'hr1');assert.equal(await getLiveApprovedEmployment(f.db,'staff'),null)}}finally{f.close()}
});
test('missing acceptance audit, wrong department, revoked invitation, unapproved request, inactive position each deny',async()=>{
 for(const change of ["DELETE FROM mqa_access_audit","UPDATE mqa_access_requests SET requested_changes_json='{}'","UPDATE mqa_access_invitations SET revoked_at='2026-12-24'","UPDATE mqa_access_requests SET status='pending'","UPDATE mqa_access_positions SET active=0","UPDATE mqa_departments SET active=0","UPDATE mqa_access_assignments SET status='suspended'"]){const f=fixture();try{f.sqlite.exec(change);assert.equal((await getLiveApprovedAssignments(f.db,'staff')).length,0,change)}finally{f.close()}}
});
test('verified Microsoft identity link needs approval audit and cannot use email or self link',async()=>{
 const f=fixture();try{assert.equal((await findApprovedMicrosoftLink(f.db,'staff',tid,oid,now)).approved_link_id,'ms-approval');assert.equal(await findApprovedMicrosoftLink(f.db,'other',tid,oid,now),null);f.sqlite.exec("DELETE FROM mqa_microsoft_link_audit");assert.equal(await findApprovedMicrosoftLink(f.db,'staff',tid,oid,now),null);}finally{f.close()}
});
test('paid and scope approval are distinct; exact identity and assignment must match',async()=>{
 const f=fixture();try{f.paid();assert.deepEqual(await getLiveApprovedWorkspaceScopes(f.db,'staff'),[]);f.scope();const scopes=await getLiveApprovedWorkspaceScopes(f.db,'staff');assert.equal(scopes[0].url,'https://mcultural.sharepoint.com/sites/HR.Services');assert.equal(scopes[0].assignment_id,'assignment');assert.deepEqual(await getLiveApprovedWorkspaceScopes(f.db,'other'),[]);f.sqlite.exec("UPDATE mqa_access_assignments SET status='ended'");assert.deepEqual(await getLiveApprovedWorkspaceScopes(f.db,'staff'),[]);}finally{f.close()}
});
test('missing SharePoint server adapter cannot grant or expose links',async()=>{
 const f=fixture();try{f.paid();f.scope();f.sqlite.exec("UPDATE mqa_workplace_resources SET enabled=1");const services=createLiveWorkplaceServices({env:f.env,getSessionUser:async()=>session});assert.equal(await services.verifyProvisioningReadiness({}),false);const r=await handleWorkplaceNavigation(new Request('https://test.invalid/access-api/my-workplace-navigation'),services,()=>now);assert.equal(r.status,403);assert.deepEqual((await r.json()).resources,[]);}finally{f.close()}
});
test('verified Microsoft login proof attaches to exact session, password session remains unverified',async()=>{
 const f=fixture();try{assert.equal(await bindLiveMicrosoftSession({env:f.env,session,identity:{tenant_id:tid,object_id:oid,expires_at:end},now}),true);const proof=f.sqlite.prepare('SELECT session_id,user_id,object_id FROM mqa_workplace_session_identities').get();assert.deepEqual({...proof},{session_id:'session',user_id:'staff',object_id:oid});assert.equal(f.sqlite.prepare("SELECT count(*) AS n FROM mqa_workplace_session_identities WHERE session_id='password'").get().n,0);}finally{f.close()}
});
test('missing production migrations fail closed rather than assuming approval',async()=>{
 const f=fixture();try{f.sqlite.exec('DROP TABLE mqa_workplace_paid_approvals');await assert.rejects(()=>getLiveApprovedEmployment(f.db,'staff'));}finally{f.close()}
});
