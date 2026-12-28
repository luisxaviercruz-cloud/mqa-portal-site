import test from 'node:test';
import assert from 'node:assert/strict';
import {eligiblePaidEmployee, handleWorkplaceAccess} from '../cloudflare/workplace-access-policy.mjs';
const now = Date.parse('2026-12-23T17:00:00Z');
const clock = () => now;
const tid = '11111111-1111-4111-8111-111111111111';
const oid = '22222222-2222-4222-8222-222222222222';
const otherOid = '33333333-3333-4333-8333-333333333333';
const home = {resource_id:'sharepoint_home',url:'https://mcultural.sharepoint.com/',access_policy:'approved_paid_employee',permission:'read',enabled:true};
const session = {verified:true,active:true,user_id:'employee-a',session_id:'session-a'};
const approved = {user_id:'employee-a',status:'active',approved_by:'exec-b',
  approved_at:'2026-12-21 12:00:00',approved_request_verified:true,starts_at:'2026-12-22T00:00:00Z',ends_at:null};
const employment = {...approved,pay_class:'paid'};
const assignment = {...approved,position_active:true,position_category:'staff'};
const identity = {linked:true,verified:true,user_id:'employee-a',session_id:'session-a',
  tenant_id:tid,object_id:oid,expires_at:'2026-12-23T18:00:00Z'};
const entitlement = {...home,user_id:'employee-a',tenant_id:tid,object_id:oid,
  status:'provisioned',managed_by:'mqa_workplace',provisioning_id:'managed-grant-a'};
const proof = {...home,user_id:'employee-a',tenant_id:tid,object_id:oid,
  actual_access_verified:true,provisioning_id:'managed-grant-a',observed_at:'2026-12-23T16:59:45Z'};
const services = overrides => ({
  tenantId:tid,verifyPortalSession:async()=>session,canViewHomeResource:async()=>true,
  getHomeResource:async()=>home,verifyProvisioningReadiness:async()=>true,
  getVerifiedMicrosoftIdentity:async()=>identity,getApprovedEmployment:async()=>employment,
  getApprovedAssignments:async()=>[assignment],getManagedHomeEntitlement:async()=>entitlement,
  verifyActualHomeRead:async()=>proof,...overrides
});
const run = async (overrides={},path='/access-api/my-workplaces',method='GET') => {
  const r = await handleWorkplaceAccess(new Request('https://test.invalid'+path,{method}),services(overrides),clock);
  return r && {status:r.status,cache:r.headers.get('cache-control'),body:await r.json()};
};
const noAccess = async overrides => {
  const r=await run(overrides);
  assert.equal(r.status,200);assert.deepEqual(r.body.resources,[]);assert.equal(r.body.identity.linked,false);
};
test('approved active paid employee with approved assignment is eligible',()=>{
  assert.equal(eligiblePaidEmployee({userId:session.user_id,employment,assignments:[assignment],now}),true);
});
test('unpaid, unknown, pending, suspended, ended, not yet active or missing pay status fail closed',()=>{
  for(const patch of [{pay_class:'unpaid'},{pay_class:undefined},{status:'pending'},{status:'suspended'},
    {status:'ended'},{starts_at:'2026-12-24T00:00:00Z'},{ends_at:'2026-12-23T17:00:00Z'},
    {starts_at:undefined},{ends_at:undefined},{starts_at:'bad date'},{approved_at:null},
    {approved_by:'employee-a'},{approved_request_verified:false},{user_id:'other'}]){
    assert.equal(eligiblePaidEmployee({userId:session.user_id,employment:{...employment,...patch},assignments:[assignment],now}),false,JSON.stringify(patch));
  }
});
test('volunteer, ambassador, board, system admin and inactive/unapproved role alone do not grant employee access',()=>{
  for(const patch of [{position_category:'volunteer'},{position_category:'ambassador'},{position_category:'board'},
    {position_category:'system'},{position_active:false},{status:'pending'},{status:'suspended'},
    {ends_at:'2026-12-23T17:00:00Z'},{approved_by:'employee-a'},{approved_request_verified:false},{user_id:'other'}]){
    assert.equal(eligiblePaidEmployee({userId:session.user_id,employment,assignments:[{...assignment,...patch}],now}),false);
  }
  assert.equal(eligiblePaidEmployee({userId:session.user_id,employment:null,assignments:[assignment],now}),false);
  assert.equal(eligiblePaidEmployee({userId:session.user_id,employment,assignments:[],now}),false);
});
test('only confirmed read entitlement produces compatible response; no cache',async()=>{
  const r=await run();
  assert.equal(r.status,200); assert.equal(r.cache,'no-store');
  assert.deepEqual(r.body.identity,{linked:true,verified:true,tenant_id:tid,object_id:oid});
  assert.deepEqual(r.body.resources,[{...home,eligible:true,provisioning_status:'provisioned',actual_access_verified:true}]);
});
test('unrelated paths pass through, no mutation method or caller-supplied user/site',async()=>{
  assert.equal(await run({},'/access-api/other'),null);
  assert.equal((await run({},'/access-api/my-workplaces','POST')).status,405);
  assert.equal((await run({},'/access-api/my-workplaces?user_id=somebody-else')).status,400);
});
test('unauthenticated or revoked Portal session fails closed',async()=>{
  for(const s of [null,{...session,active:false},{...session,verified:false},{...session,session_id:null}]){
    assert.equal((await run({verifyPortalSession:async()=>s})).status,401);
  }
});
test('scope check protects admin registry; enablement requires real connector readiness',async()=>{
  const path='/access-api/workplace-resources';
  assert.equal((await run({canViewHomeResource:async()=>false},path)).status,403);
  const yes=await run({},path);
  assert.deepEqual(yes.body.resources,[{...home,provisioning_verified:true}]);
  const no=await run({verifyProvisioningReadiness:async()=>false},path);
  assert.equal(no.body.resources[0].provisioning_verified,false);
  const disabled=await run({getHomeResource:async()=>({...home,enabled:false})},path);
  assert.equal(disabled.body.resources[0].enabled,false);assert.equal(disabled.body.resources[0].provisioning_verified,false);
});
test('disabled or altered registry and unverified connector never expose shortcut',async()=>{
  for(const resource of [null,{...home,enabled:false},{...home,url:'https://mcultural.sharepoint.com/sites/HR'},
    {...home,permission:'edit'},{...home,resource_id:'sharepoint_executive'}])
    await noAccess({getHomeResource:async()=>resource});
  await noAccess({verifyProvisioningReadiness:async()=>false});
  await noAccess({tenantId:null});
});
test('wrong user/session/tenant, unlinked identity, unverified or expired token fail closed',async()=>{
  for(const patch of [{user_id:'other'},{session_id:'b'},{tenant_id:otherOid},{linked:false},{verified:false},
    {object_id:'not-a-guid'},{expires_at:'2026-12-23T16:59:00Z'}])
    await noAccess({getVerifiedMicrosoftIdentity:async()=>({...identity,...patch})});
});
test('pending, revoked, wrong member or unmanaged permission are not provisioned entitlements',async()=>{
  for(const patch of [{status:'pending'},{status:'revoked'},{status:'failed'},{object_id:otherOid},
    {tenant_id:otherOid},{user_id:'other'},{permission:'edit'},{managed_by:'external'},{provisioning_id:null}])
    await noAccess({getManagedHomeEntitlement:async()=>({...entitlement,...patch})});
});
test('proof requires same immutable identity, resource, managed grant and recent explicit confirmed access',async()=>{
  for(const patch of [{actual_access_verified:false},{object_id:otherOid},{tenant_id:otherOid},
    {user_id:'other'},{url:'https://mcultural.sharepoint.com/sites/HR'},{provisioning_id:'another'},
    {observed_at:'2026-12-23T16:58:59Z'},{observed_at:'2026-12-23T17:00:01Z'}])
    await noAccess({verifyActualHomeRead:async()=>({...proof,...patch})});
});
test('suspension or entitlement reconfiguration during connector request denies result',async()=>{
  let calls=0;
  await noAccess({getApprovedEmployment:async()=>calls++===0?employment:{...employment,status:'suspended'}});
  calls=0;
  await noAccess({getManagedHomeEntitlement:async()=>calls++===0?entitlement:{...entitlement,status:'revoked'}});
  calls=0;
  await noAccess({verifyPortalSession:async()=>calls++===0?session:{...session,active:false}});
});
test('backend faults never leak error details and never grant access',async()=>{
  const r=await run({verifyActualHomeRead:async()=>{throw Error('private connector secret or incident');}});
  assert.equal(r.status,503); assert.equal(r.cache,'no-store');assert.equal(r.body.error,'Workplace unavailable');
  assert.equal(JSON.stringify(r).includes('private connector'),false);
});
test('no runtime adapters configured path fails securely',async()=>{
  const response=await handleWorkplaceAccess(new Request('https://test.invalid/access-api/my-workplaces'),{},clock);
  assert.equal(response.status,503);
});
