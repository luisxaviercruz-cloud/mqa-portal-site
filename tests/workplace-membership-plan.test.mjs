import test from 'node:test';
import assert from 'node:assert/strict';
import {HOME_SITE,planHomeMembership} from '../cloudflare/workplace-membership-plan.mjs';
const now=Date.parse('2026-12-23T17:00:00Z');
const tenant_id='11111111-1111-4111-8111-111111111111';
const object_id='22222222-2222-4222-8222-222222222222';
const other='33333333-3333-4333-8333-333333333333';
const user_id='employee-a';
const scope={...HOME_SITE,tenant_id,group_id:42};
const target={...scope,object_id,user_id};
const observed_at='2026-12-23T16:59:50Z';
const approved={user_id,status:'active',approved_by:'reviewer-b',approved_at:'2026-12-21T00:00:00Z',
 approved_request_verified:true,starts_at:'2026-12-22T00:00:00Z',ends_at:null};
const config={...scope,enabled:true,connector_ready:true};
const event={event_id:'event-a',action:'grant',verified:true,approved_request_verified:true,
 approver_authorized:true,approved_request_id:'request-a',user_id,tenant_id,object_id,
 approved_at:approved.approved_at,approved_by:approved.approved_by};
const groupProof={...scope,integration_dedicated:true,read_only_verified:true,
 owner_only_membership:true,self_join_disabled:true,observed_at};
const membership={...target,verified:true,present:false,observed_at};
const ledger={...target,managed_by:'mqa_workplace',provisioning_id:'p-a',
 status:'provisioned',ownership_verified:true,exact_write_receipt_id:'receipt-a'};
const session={verified:true,active:true,user_id,session_id:'session-a'};
const identity={verified:true,linked:true,user_id,session_id:session.session_id,tenant_id,
 object_id,expires_at:'2026-12-23T18:00:00Z'};
const input={now,config,event,groupProof,membership,ledger:null,
 employment:{...approved,pay_class:'paid'},assignments:[{...approved,position_active:true,position_category:'staff'}],
 session,identity};
const plan=(patch={})=>planHomeMembership({...input,...patch}).action;
const revoke={...event,action:'revoke',reason:'employment-suspended',revocation_basis_verified:true};
const managedPresent={...membership,present:true,managed_entry_verified:true};
test('new verified paid employee produces proposal only',()=>{
 assert.equal(plan(),'propose-add');
 assert.equal(Object.isFrozen(planHomeMembership(input)),true);
});
test('disabled resource, unready connector, arbitrary site or group never proposes write',()=>{
 for(const patch of [{enabled:false},{connector_ready:false},{permission:'edit'},{url:'https://mcultural.sharepoint.com/sites/HR'},
  {site_id:'other'},{group_id:null},{group_id:0},{tenant_id:'invalid'}])
  assert.equal(plan({config:{...config,...patch}}),'hold');
});
test('wrong or stale group, broad group, weak read controls, public self join fail closed',()=>{
 for(const patch of [{group_id:4},{integration_dedicated:false},{read_only_verified:false},{owner_only_membership:false},
  {self_join_disabled:false},{tenant_id:other},{observed_at:'2026-12-23T16:58:59Z'}])
  assert.equal(plan({groupProof:{...groupProof,...patch}}),'hold');
});
test('unverified event, spoofed identity, self approval and unknown approval are denied',()=>{
 for(const patch of [{verified:false},{approved_request_verified:false},{approver_authorized:false},{approved_by:user_id},
  {approved_request_id:null},{object_id:'invalid'},{tenant_id:other},{approved_at:'2026-12-24T00:00:00Z'}])
  assert.equal(plan({event:{...event,...patch}}),'hold');
});
test('missing, stale, wrong-user membership observation does not trigger a write',()=>{
 for(const patch of [{verified:false},{present:undefined},{user_id:'other'},{object_id:other},{group_id:43},
  {observed_at:'2026-12-23T17:00:01Z'}])
  assert.equal(plan({membership:{...membership,...patch}}),'hold');
 assert.equal(plan({membership:null}),'hold');
});
test('paid status and approved role required',()=>{
 for(const patch of [{pay_class:'unpaid'},{pay_class:null},{status:'suspended'},{approved_by:user_id}])
  assert.equal(plan({employment:{...input.employment,...patch}}),'hold');
 assert.equal(plan({employment:null}),'hold');
 assert.equal(plan({assignments:[{...input.assignments[0],position_category:'volunteer'}]}),'hold');
});
test('verified Microsoft identity in the same active session is required',()=>{
 for(const patch of [{verified:false},{linked:false},{object_id:other},{tenant_id:other},{session_id:'wrong'},
  {expires_at:'2026-12-23T16:59:00Z'}])
  assert.equal(plan({identity:{...identity,...patch}}),'hold');
 assert.equal(plan({session:{...session,active:false}}),'hold');
});
test('pre-existing membership is preserved, never adopted',()=>{
 assert.equal(plan({membership:{...membership,present:true}}),'preserve');
 assert.equal(plan({event:revoke,membership:{...membership,present:true}}),'preserve');
});
test('managed repeat verification is idempotent; drift or pending grant is not silently retried',()=>{
 assert.equal(plan({ledger,membership:managedPresent}),'propose-verify');
 assert.equal(plan({ledger}),'manual-review');
 for(const patch of [{status:'pending'},{status:'failed'},{status:'revoked'},{ownership_verified:false},{exact_write_receipt_id:null}])
  assert.equal(plan({ledger:{...ledger,...patch},membership:managedPresent}),'manual-review');
});
test('ambiguous membership provenance, wrong group or other user ledger never removes',()=>{
 assert.equal(plan({event:revoke,ledger,membership:{...membership,present:true}}),'manual-review');
 assert.equal(plan({event:revoke,ledger:{...ledger,object_id:other},membership:managedPresent}),'manual-review');
 assert.equal(plan({event:revoke,ledger:{...ledger,managed_by:'external'},membership:managedPresent}),'manual-review');
});
test('approved managed revocation works independently of employee login',()=>{
 assert.equal(plan({event:revoke,ledger,membership:managedPresent,session:null,identity:null,employment:null}),
 'propose-revoke');
 assert.equal(plan({event:revoke,ledger,session:null,identity:null}),'record-absent');
 assert.equal(plan({event:revoke,ledger:{...ledger,status:'revoked'}}),'no-change');
});
test('missing records alone do not trigger revocation; explicit verified permitted basis required',()=>{
 assert.equal(plan({event:{...revoke,revocation_basis_verified:false},ledger,membership:managedPresent}),'hold');
 assert.equal(plan({event:{...revoke,reason:'unknown'},ledger,membership:managedPresent}),'hold');
 assert.equal(plan({event,employment:null,ledger,membership:managedPresent}),'hold');
});
