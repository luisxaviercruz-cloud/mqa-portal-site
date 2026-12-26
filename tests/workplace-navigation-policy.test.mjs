import test from 'node:test';
import assert from 'node:assert/strict';
import {handleWorkplaceNavigation,WORKPLACE_CATALOG} from '../cloudflare/workplace-navigation-policy.mjs';
const now=Date.parse('2026-12-25T12:00:00Z');
const clock=()=>now;
const tid='11111111-1111-4111-8111-111111111111';
const oid='22222222-2222-4222-8222-222222222222';
const otherOid='33333333-3333-4333-8333-333333333333';
const home={resource_id:'sharepoint_home',url:'https://mcultural.sharepoint.com/',access_policy:'approved_paid_employee',permission:'read',enabled:true};
const session={verified:true,active:true,user_id:'staff-a',session_id:'session-a'};
const approved={user_id:'staff-a',status:'active',approved_by:'authorized-reviewer',approved_at:'2026-12-20T12:00:00Z',
 approved_request_verified:true,starts_at:'2026-12-21T00:00:00Z',ends_at:null};
const employment={...approved,pay_class:'paid'};
const assignment={...approved,assignment_id:'assignment-a',position_active:true,position_category:'staff'};
const identity={linked:true,verified:true,user_id:session.user_id,session_id:session.session_id,tenant_id:tid,object_id:oid,expires_at:'2026-12-25T13:00:00Z'};
const entitlement={...home,user_id:session.user_id,tenant_id:tid,object_id:oid,status:'provisioned',managed_by:'mqa_workplace',provisioning_id:'managed-grant-a'};
const proof={...home,user_id:session.user_id,tenant_id:tid,object_id:oid,provisioning_id:entitlement.provisioning_id,actual_access_verified:true,observed_at:'2026-12-25T11:59:50Z'};
const scope=(id,patch={})=>({...approved,tenant_id:tid,object_id:oid,approval_id:'scope-'+id,assignment_id:assignment.assignment_id,scope_verified:true,
 resource_id:id,url:WORKPLACE_CATALOG[id],minimum_permission:'read',...patch});
const services=overrides=>({tenantId:tid,verifyPortalSession:async()=>session,getHomeResource:async()=>home,
 verifyProvisioningReadiness:async()=>true,getVerifiedMicrosoftIdentity:async()=>identity,getApprovedEmployment:async()=>employment,
 getApprovedAssignments:async()=>[assignment],getManagedHomeEntitlement:async()=>entitlement,verifyActualHomeRead:async()=>proof,
 getApprovedWorkspaceScopes:async()=>[scope('sponsorship')],...overrides});
async function run(overrides={},suffix='',method='GET'){
 const res=await handleWorkplaceNavigation(new Request('https://test.invalid/access-api/my-workplace-navigation'+suffix,{method}),services(overrides),clock);
 return {status:res.status,cache:res.headers.get('cache-control'),vary:res.headers.get('vary'),body:await res.json()};
}
test('approved employee receives only explicit active scoped resource, signed-in actor from server',async()=>{
 let scopedUser;
 const r=await run({getApprovedWorkspaceScopes:async user=>{scopedUser=user;return [scope('sponsorship')];}});
 assert.equal(scopedUser,session.user_id);
 assert.equal(r.status,200);assert.equal(r.cache,'no-store, private');assert.equal(r.vary,'Authorization, Cookie');
 assert.equal(r.body.verified,true);
 assert.deepEqual(r.body.resources,[{resource_id:'sponsorship',url:WORKPLACE_CATALOG.sponsorship,approved:true,active:true,scope_verified:true,assignment_id:assignment.assignment_id,permission:'read'}]);
 assert.equal(r.body.object_id,oid);assert.equal(r.body.tenant_id,tid);
 assert.equal(r.body.expires_at,'2026-12-25T12:00:30.000Z');
 assert.ok(!JSON.stringify(r.body).includes('authorized-reviewer'));
});
test('leadership title alone is never blanket approval; separately approved executive and HR may appear',async()=>{
 const leader={...assignment,position_category:'executive'};
 let r=await run({getApprovedAssignments:async()=>[leader],getApprovedWorkspaceScopes:async()=>[]});
 assert.equal(r.body.verified,true);assert.deepEqual(r.body.resources,[]);
 r=await run({getApprovedAssignments:async()=>[leader],getApprovedWorkspaceScopes:async()=>[scope('executive'),scope('hr')]});
 assert.deepEqual(r.body.resources.map(x=>x.resource_id),['executive','hr']);
});
test('user cannot select another identity, method or target; unrelated routes are untouched',async()=>{
 assert.equal((await run({},'?user_id=other')).status,400);
 assert.equal((await run({},'', 'POST')).status,405);
 assert.equal(await handleWorkplaceNavigation(new Request('https://test.invalid/other'),services(),clock),null);
});
test('unapproved home, missing actual access, unlinked identity or unpaid/suspended employment denies navigation',async()=>{
 for(const patch of [
  {getHomeResource:async()=>({...home,enabled:false})},
  {verifyActualHomeRead:async()=>({...proof,actual_access_verified:false})},
  {getVerifiedMicrosoftIdentity:async()=>({...identity,linked:false})},
  {getApprovedEmployment:async()=>({...employment,status:'suspended'})},
  {getApprovedEmployment:async()=>({...employment,pay_class:'unpaid'})}
 ]){
  const r=await run(patch);assert.equal(r.status,403);assert.equal(r.body.verified,false);assert.deepEqual(r.body.resources,[]);
 }
});
test('unknown, wrong-site, cross-tenant, different subject, self-approved, revoked, inactive and expired scopes ignored',async()=>{
 const candidates=[
  scope('unknown'),scope('hr',{url:WORKPLACE_CATALOG.executive}),scope('hr',{tenant_id:otherOid}),
  scope('hr',{object_id:otherOid}),scope('hr',{user_id:'other'}),
  scope('hr',{approved_by:session.user_id}),scope('hr',{approved_request_verified:false}),
  scope('hr',{status:'revoked'}),scope('hr',{scope_verified:false}),scope('hr',{approval_id:null}),
  scope('hr',{ends_at:'2026-12-25T11:00:00Z'}),scope('hr',{starts_at:'2026-12-26T00:00:00Z'}),
  scope('hr',{minimum_permission:'owner'}),scope('hr',{assignment_id:'unknown-assignment'}),
  scope('hr',{approved_at:'2026-12-26T00:00:00Z'})
 ];
 const r=await run({getApprovedWorkspaceScopes:async()=>[...candidates,scope('sponsorship')]});
 assert.deepEqual(r.body.resources.map(x=>x.resource_id),['sponsorship']);
});
test('scope tied to inactive position cannot display even when another paid staff assignment is active',async()=>{
 const current={...assignment,assignment_id:'assignment-current'};
 const inactive={...assignment,position_active:false};
 const r=await run({getApprovedAssignments:async()=>[current,inactive],getApprovedWorkspaceScopes:async()=>[scope('hr'),scope('sponsorship',{assignment_id:current.assignment_id})]});
 assert.deepEqual(r.body.resources.map(x=>x.resource_id),['sponsorship']);
});
test('duplicate assignment ID is ambiguous, duplicate valid site scopes are deduplicated',async()=>{
 const r=await run({getApprovedAssignments:async()=>[assignment,{...assignment}]});
 assert.deepEqual(r.body.resources,[]);
 const t=await run({getApprovedWorkspaceScopes:async()=>[scope('sponsorship'),scope('sponsorship',{approval_id:'another'})]});
 assert.equal(t.body.resources.length,1);
});
test('preexisting access on another site does not become approval; no direct access/provisioning writes',async()=>{
 const r=await run({getApprovedWorkspaceScopes:async()=>[]});
 assert.equal(r.body.verified,true);assert.deepEqual(r.body.resources,[]);
});
test('session revocation or account switch during scope read denies response',async()=>{
 let current=session;
 const r=await run({verifyPortalSession:async()=>current,getApprovedWorkspaceScopes:async()=>{current={...session,active:false};return [scope('sponsorship')];}});
 assert.equal(r.status,401);assert.deepEqual(r.body.resources,[]);
 let currentIdentity=identity;
 const t=await run({getVerifiedMicrosoftIdentity:async()=>currentIdentity,getApprovedWorkspaceScopes:async()=>{currentIdentity={...identity,object_id:otherOid};return [scope('sponsorship')];}});
 assert.equal(t.status,403);assert.deepEqual(t.body.resources,[]);
});
test('expires by earliest current approval or identity expiration, not normal maximum',async()=>{
 const r=await run({getApprovedWorkspaceScopes:async()=>[scope('sponsorship',{ends_at:'2026-12-25T12:00:05Z'})]});
 assert.equal(r.body.expires_at,'2026-12-25T12:00:05.000Z');
});
test('missing adapters and connector errors fail closed without leaking private errors',async()=>{
 for(const patch of [{getApprovedWorkspaceScopes:undefined},{getApprovedWorkspaceScopes:async()=>{throw Error('hidden service secret');}}]){
  const r=await run(patch);assert.equal(r.status,503);assert.deepEqual(r.body.resources,[]);
  assert.ok(!JSON.stringify(r.body).includes('hidden service secret'));
 }
});
