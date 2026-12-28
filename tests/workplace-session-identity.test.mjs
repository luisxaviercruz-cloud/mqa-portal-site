import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {bindMicrosoftSession,getMicrosoftSessionProof} from '../cloudflare/workplace-session-identity.mjs';

const now=Date.parse('2026-12-23T17:00:00Z');
const tenantId='11111111-1111-4111-8111-111111111111';
const objectId='22222222-2222-4222-8222-222222222222';
const other='33333333-3333-4333-8333-333333333333';
const session={verified:true,active:true,user_id:'employee-a',session_id:'session-a'};
const assertion={verified:true,consumedChallenge:true,tenant_id:tenantId,object_id:objectId,expires_at:'2026-12-23T17:30:00Z'};
const approved={approved:true,approved_link_id:'approval-a',user_id:session.user_id,tenant_id:tenantId,object_id:objectId};
const migration=readFileSync(new URL('../database/mqa-workplace-session-identity-STAGING.sql',import.meta.url),'utf8');
function fixture(){
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec(`PRAGMA foreign_keys=ON;
 CREATE TABLE users(id TEXT PRIMARY KEY,status TEXT,email_verified INTEGER);
 CREATE TABLE auth_sessions_v2(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),
  expires_at TEXT,revoked_at TEXT);
 INSERT INTO users VALUES('employee-a','active',1),('employee-b','active',1);
 INSERT INTO auth_sessions_v2 VALUES('session-a','employee-a','2026-12-23T18:00:00Z',NULL),
   ('session-b','employee-a','2026-12-23T18:00:00Z',NULL),
   ('session-other','employee-b','2026-12-23T18:00:00Z',NULL);`);
 sqlite.exec(migration);
 const db={prepare:(sql)=>({bind:(...args)=>({
  first:async()=>sqlite.prepare(sql).get(...args)||null,
  run:async()=>({meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}})
 })})};
 let link=approved;
 const opts={db,tenantId,resolveApprovedLink:async()=>link,session,assertion,now};
 return {sqlite,opts,updateLink:x=>{link=x},close:()=>sqlite.close()};
}
test('migration idempotent; no access or proof rows created',()=>{
 const f=fixture();try{f.sqlite.exec(migration);
 assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM mqa_workplace_session_identities').get().n,0);
 assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM users').get().n,2);
 }finally{f.close()}
});
test('verified Microsoft authentication creates metadata only; exact Portal session sees proof',async()=>{
 const f=fixture();try{
 assert.equal(await bindMicrosoftSession(f.opts),true);
 const p=await getMicrosoftSessionProof(f.opts);
 assert.deepEqual(p,{linked:true,verified:true,user_id:session.user_id,session_id:session.session_id,tenant_id:tenantId,object_id:objectId,expires_at:'2026-12-23T17:30:00.000Z'});
 const keys=Object.keys(f.sqlite.prepare('SELECT * FROM mqa_workplace_session_identities').get());
 for(const name of ['id_token','access_token','token_hash','password','refresh_token'])assert.equal(keys.includes(name),false);
 }finally{f.close()}
});
test('password session, other session/user or spoofed session is never promoted',async()=>{
 const f=fixture();try{
 assert.equal(await getMicrosoftSessionProof(f.opts),null);
 assert.equal(await bindMicrosoftSession(f.opts),true);
 for(const patch of [{session_id:'session-b'},{session_id:'session-other'},{user_id:'employee-b'},{verified:false},{active:false}]){
  assert.equal(await getMicrosoftSessionProof({...f.opts,session:{...session,...patch}}),null);
 }
 assert.equal(await bindMicrosoftSession({...f.opts,session:{...session,session_id:'session-other'}}),false);
 }finally{f.close()}
});
test('assertions missing verified signature/challenge evidence, wrong tenant, expired or malformed identity cannot bind',async()=>{
 const f=fixture();try{
 for(const patch of [{verified:false},{consumedChallenge:false},{tenant_id:other},{object_id:'bad'},
  {expires_at:'2026-12-23T16:59:00Z'},{expires_at:undefined}]){
  assert.equal(await bindMicrosoftSession({...f.opts,assertion:{...assertion,...patch}}),false);
 }
 assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM mqa_workplace_session_identities').get().n,0);
 }finally{f.close()}
});
test('must be current approved link; no link, incorrect account, tenant or object ID fails',async()=>{
 const f=fixture();try{
 for(const l of [null,{...approved,approved:false},{...approved,user_id:'employee-b'},
  {...approved,object_id:other},{...approved,tenant_id:other},{...approved,approved_link_id:null}]){
  f.updateLink(l);assert.equal(await bindMicrosoftSession(f.opts),false);
 }
 }finally{f.close()}
});
test('session proof is immutable; reauth cannot overwrite an existing session identity',async()=>{
 const f=fixture();try{
 assert.equal(await bindMicrosoftSession(f.opts),true);
 f.updateLink({...approved,approved_link_id:'approval-b',object_id:other});
 assert.equal(await bindMicrosoftSession({...f.opts,assertion:{...assertion,object_id:other}}),false);
 assert.equal(await getMicrosoftSessionProof(f.opts),null);
 assert.equal(f.sqlite.prepare('SELECT object_id FROM mqa_workplace_session_identities').get().object_id,objectId);
 }finally{f.close()}
});
test('token expiry bounded by Portal session expiry; expired proof is denied',async()=>{
 const f=fixture();try{
 f.sqlite.prepare('UPDATE auth_sessions_v2 SET expires_at=? WHERE id=?').run('2026-12-23T17:05:00Z',session.session_id);
 assert.equal(await bindMicrosoftSession(f.opts),true);
 const p=await getMicrosoftSessionProof(f.opts);
 assert.equal(p.expires_at,'2026-12-23T17:05:00.000Z');
 assert.equal(await getMicrosoftSessionProof({...f.opts,now:Date.parse('2026-12-23T17:05:00Z')}),null);
 }finally{f.close()}
});
test('revocation, deactivation, changed link approval or expired Portal session invalidate proof',async()=>{
 for(const action of ['revoke','disable','unverify','relink','expire','unlink']){
  const f=fixture();try{
   assert.equal(await bindMicrosoftSession(f.opts),true);
   if(action==='revoke')f.sqlite.prepare('UPDATE auth_sessions_v2 SET revoked_at=? WHERE id=?').run('2026-12-23T17:01:00Z',session.session_id);
   if(action==='disable')f.sqlite.prepare('UPDATE users SET status=? WHERE id=?').run('inactive',session.user_id);
   if(action==='unverify')f.sqlite.prepare('UPDATE users SET email_verified=0 WHERE id=?').run(session.user_id);
   if(action==='relink')f.updateLink({...approved,approved_link_id:'approval-new'});
   if(action==='unlink')f.updateLink(null);
   if(action==='expire')f.sqlite.prepare('UPDATE auth_sessions_v2 SET expires_at=? WHERE id=?').run('2026-12-23T16:55:00Z',session.session_id);
   assert.equal(await getMicrosoftSessionProof(f.opts),null,action);
  }finally{f.close()}
 }
});
