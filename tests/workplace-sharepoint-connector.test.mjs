import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync,verify,constants} from 'node:crypto';
import {HOME_SITE} from '../cloudflare/workplace-membership-plan.mjs';
import {HOME_GROUP_TITLE,probeAuthorizedHomeConnection,createNativeHomeConnector,createSharePointTokenProvider,permissionMask,createHomeProofAdapter} from '../cloudflare/workplace-sharepoint-connector.mjs';
const tenant='11111111-1111-4111-8111-111111111111',app='33333333-3333-4333-8333-333333333333',oid='22222222-2222-4222-8222-222222222222',receipt='44444444-4444-4444-8444-444444444444';
const clock=()=>Date.parse('2026-12-25T12:00:00Z');
const site='01669a98-2dbd-4cc0-b2fc-c3ba69856c18',web='620c607e-2702-48b6-8f28-0106cd8f9713';
const cfg={...HOME_SITE,tenant_id:tenant,group_id:12,owner_id:3,read_role_id:1073741826,read_high:'176',read_low:'138612833',aad_issuer:'test-issuer',home_page_path:'/SitePages/Home.aspx',exclusive_group_verified:true,enabled:true,write_enabled:true};
const target={...HOME_SITE,user_id:'staff',tenant_id:tenant,object_id:oid,group_id:12,principal_id:44};
const json=(v,status=200,headers={})=>new Response(JSON.stringify(v),{status,headers:{'Content-Type':'application/json',...headers}});
function nativeFixture({change={},present=false,config=cfg}={}){
 const calls=[];let member=present;
 const principal={Id:44,LoginName:'i:0#.f|membership|employee@example.test',PrincipalType:1,IsSiteAdmin:false,AadObjectId:{NameId:oid,NameIdIssuer:'test-issuer'}};
 const base='/_api/web/sitegroups(12)';
 const fetcher=async(url,options)=>{
  const u=new URL(url);calls.push({path:u.pathname,method:options.method,query:u.searchParams,body:options.body});
  assert.equal(u.origin,'https://mcultural.sharepoint.com');assert.equal(options.redirect,'error');
  assert.equal(options.headers.Authorization,'Bearer synthetic-only-token');
  const path=u.pathname;
  if(path==='/_api/site')return json({Id:site,...change.site});
  if(path==='/_api/web')return json({Id:web,Url:'https://mcultural.sharepoint.com',ServerRelativeUrl:'/',HasUniqueRoleAssignments:true,...change.web});
  if(path==='/_api/web/rootfolder')return json({WelcomePage:'SitePages/Home.aspx',...change.rootFolder});
  if(path===base)return json({Id:12,Title:HOME_GROUP_TITLE,Owner:{Id:3},AllowMembersEditMembership:false,AllowRequestToJoinLeave:false,AutoAcceptRequestToJoinLeave:false,...change.group});
  if(path==='/_api/web/roleassignments/getbyprincipalid(12)')return json({PrincipalId:12,RoleDefinitionBindings:[{Id:cfg.read_role_id,RoleTypeKind:2,BasePermissions:{High:176,Low:138612833}}],...change.roles});
  if(path==='/_api/web/siteusers/getbyid(44)')return json({...principal,...change.principal});
  if(path===base+'/users'&&options.method==='GET')return json({value:member?[{Id:44,LoginName:principal.LoginName}]:[],...change.membership});
  if(path===base+'/users'&&options.method==='POST'){assert.equal(JSON.parse(options.body).LoginName,principal.LoginName);member=true;return json({},201,change.missingReceipt?{}:{SPRequestGuid:receipt});}
  if(path===base+'/users/removeById(44)'&&options.method==='POST'){member=false;return new Response(null,{status:204,headers:{SPRequestGuid:receipt}});}
  if(path==='/_api/web/GetFileByServerRelativePath(decodedurl=@p)/ListItemAllFields/getUserEffectivePermissions(@u)'){assert.equal(u.searchParams.get('@p'),"'/SitePages/Home.aspx'");return json({High:176,Low:138612833,...change.pageEffective});}
  if(path==='/_api/web/getUserEffectivePermissions(@u)')return json({High:176,Low:138612833,...change.effective});
  throw Error('unexpected');
 };
 const native=createNativeHomeConnector({config,tokenForSharePoint:async()=> 'synthetic-only-token',fetcher,clock});
 return {native,calls,present:()=>member};
}
test('certificate assertion is correctly signed PS256, scoped to SharePoint only, cached and never follows redirects',async()=>{
 const pair=generateKeyPairSync('rsa',{modulusLength:2048});
 const pem=pair.privateKey.export({type:'pkcs8',format:'pem'}).toString();
 let calls=0;
 const provider=createSharePointTokenProvider({tenantId:tenant,appId:app,certificateSha256:'A'.repeat(43),privateKeyPem:pem,clock,fetcher:async(url,o)=>{
  calls++;assert.equal(url,'https://login.microsoftonline.com/'+tenant+'/oauth2/v2.0/token');
  assert.equal(o.redirect,'error');const params=new URLSearchParams(o.body);assert.equal(params.get('scope'),'https://mcultural.sharepoint.com/.default');
  const [a,b,c]=params.get('client_assertion').split('.');
  const header=JSON.parse(Buffer.from(a,'base64url')),payload=JSON.parse(Buffer.from(b,'base64url'));
  assert.equal(header.alg,'PS256');assert.equal(header['x5t#S256'],'A'.repeat(43));assert.equal(payload.aud,url);assert.equal(payload.iss,app);assert.equal(payload.sub,app);assert.equal(payload.exp-payload.iat,300);
  assert(verify('sha256',Buffer.from(a+'.'+b),{key:pair.publicKey,padding:constants.RSA_PKCS1_PSS_PADDING,saltLength:32},Buffer.from(c,'base64url')));
  return json({access_token:'synthetic-only-token',token_type:'Bearer',expires_in:3600});
 }});
 assert.equal(await provider(),'synthetic-only-token');assert.equal(await provider(),'synthetic-only-token');assert.equal(calls,1);
});
test('native group requires exact Home site IDs and standard read permission role/mask',async()=>{
 assert.equal(HOME_GROUP_TITLE,'MQA Paid Employees - Home Read');
 const f=nativeFixture();assert.equal((await f.native.inspectGroup()).read_only_verified,true);
 for(const change of [{site:{Id:'wrong'}},{web:{Url:'https://mcultural.sharepoint.com/sites/HR.Services'}},{rootFolder:{WelcomePage:'SitePages/Other.aspx'}},{group:{AllowMembersEditMembership:true}},{group:{AllowRequestToJoinLeave:true}},{group:{Title:'Visitors'}},{group:{Title:'MQA+ Paid Employees - Home Read'}},{group:{Owner:{Id:99}}},{roles:{RoleDefinitionBindings:[{Id:cfg.read_role_id,RoleTypeKind:2,BasePermissions:{High:176,Low:138612835}}]}},{roles:{RoleDefinitionBindings:[]}}]){
  await assert.rejects(()=>nativeFixture({change}).native.inspectGroup());
 }
 assert.throws(()=>permissionMask({High:-1,Low:2}));
 assert.throws(()=>nativeFixture({config:{...cfg,read_low:'138612835'}}));
});
test('private bootstrap only requests the approved app token and exactly five Home metadata GETs; flags remain off',async()=>{
 const pinned={tenant_id:tenant,app_id:app,group_id:77,owner_id:9,read_role_id:1073741826};
 const pair=generateKeyPairSync('rsa',{modulusLength:2048});
 const env={MS_TENANT_ID:tenant,MS_CLIENT_ID:'88888888-8888-4888-8888-888888888888',MQA_WORKPLACE_APPROVED_HOME_CONFIG:JSON.stringify(pinned),MQA_WORKPLACE_SPO_TENANT_ID:pinned.tenant_id,MQA_WORKPLACE_SPO_APP_ID:pinned.app_id,
  MQA_WORKPLACE_SPO_CERT_SHA256:'A'.repeat(43),MQA_WORKPLACE_SPO_PRIVATE_KEY_PEM:pair.privateKey.export({type:'pkcs8',format:'pem'}).toString()};
 const paths=[];let tokenCalls=0;
 const fetcher=async(url,o)=>{
  const u=new URL(url);
  if(u.origin==='https://login.microsoftonline.com'){
   tokenCalls++;assert.equal(o.method,'POST');assert.equal(u.pathname,'/'+pinned.tenant_id+'/oauth2/v2.0/token');
   const params=new URLSearchParams(o.body);assert.equal(params.get('client_id'),pinned.app_id);assert.equal(params.get('scope'),'https://mcultural.sharepoint.com/.default');
   return json({access_token:'synthetic-only-token',token_type:'Bearer',expires_in:3600});
  }
  assert.equal(u.origin,'https://mcultural.sharepoint.com');assert.equal(o.method,'GET');
  paths.push(u.pathname);assert.equal(o.headers.Authorization,'Bearer synthetic-only-token');
  const replies={
   '/_api/site':{Id:site},
   '/_api/web':{Id:web,Url:'https://mcultural.sharepoint.com',ServerRelativeUrl:'/',HasUniqueRoleAssignments:true},
   '/_api/web/rootfolder':{WelcomePage:'SitePages/Home.aspx'},
   '/_api/web/sitegroups(77)':{Id:77,Title:'MQA Paid Employees - Home Read',Owner:{Id:9},AllowMembersEditMembership:false,AllowRequestToJoinLeave:false,AutoAcceptRequestToJoinLeave:false},
   '/_api/web/roleassignments/getbyprincipalid(77)':{PrincipalId:77,RoleDefinitionBindings:[{Id:1073741826,RoleTypeKind:2,BasePermissions:{High:176,Low:138612833}}]}
  };
  assert(replies[u.pathname]);return json(replies[u.pathname]);
 };
 const check=await probeAuthorizedHomeConnection(env,{fetcher,clock});
 assert.equal(check.group_id,77);assert.equal(check.group_title,HOME_GROUP_TITLE);assert.equal(check.read_only_verified,true);
 assert.equal(check.read_high,'176');assert.equal(check.read_low,'138612833');assert.equal(check.home_page_path,'/SitePages/Home.aspx');
 assert.equal(tokenCalls,1);assert.equal(paths.length,5);assert(!paths.some(p=>p.includes('/users')));
 assert(!JSON.stringify(check).includes('synthetic-only-token'));assert(!JSON.stringify(check).includes('PRIVATE KEY'));
 await assert.rejects(()=>probeAuthorizedHomeConnection({...env,MQA_WORKPLACE_SPO_APP_ID:oid},{fetcher:()=>{throw Error('must not call network');}}));
 await assert.rejects(()=>probeAuthorizedHomeConnection({...env,MQA_WORKPLACE_SPO_TENANT_ID:oid},{fetcher:()=>{throw Error('must not call network');}}));
 // Group mismatches or unsafe settings cause a failed read-only probe, never an attempted correction.
 await assert.rejects(()=>probeAuthorizedHomeConnection(env,{clock,fetcher:async(url,o)=>{
  if(new URL(url).pathname==='/_api/web/sitegroups(77)')return json({Id:77,Title:'Wrong group'});
  return fetcher(url,o);
 }}));
});
test('exact AadObjectId and issuer required; wrong user, group or site never calls membership write',async()=>{
 for(const change of [{principal:{AadObjectId:{NameId:tenant,NameIdIssuer:'test-issuer'}}},{principal:{AadObjectId:{NameId:oid,NameIdIssuer:'other'}}},{principal:{IsSiteAdmin:true}},{principal:{AadObjectId:null}}]){
  const f=nativeFixture({change});await assert.rejects(()=>f.native.change(target,'add'));assert.equal(f.calls.filter(x=>x.method==='POST').length,0);
 }
 const f=nativeFixture();await assert.rejects(()=>f.native.change({...target,group_id:99},'add'));assert.equal(f.calls.length,0);
 await assert.rejects(()=>f.native.change({...target,url:'https://mcultural.sharepoint.com/sites/HR.Services'},'add'));assert.equal(f.calls.length,0);
});
test('dedicated native group add then removal use exact group, member and verified receipt',async()=>{
 const f=nativeFixture();assert.equal((await f.native.membership(target)).present,false);
 const added=await f.native.change(target,'add');assert.equal(added.request_id,receipt);assert.equal(f.present(),true);
 const removed=await f.native.change(target,'remove');assert.equal(removed.present,false);assert.equal(f.present(),false);
 assert.deepEqual(f.calls.filter(x=>x.method==='POST').map(x=>x.path),['/_api/web/sitegroups(12)/users','/_api/web/sitegroups(12)/users/removeById(44)']);
});
test('pre-existing direct membership preserved and writes disabled reject any calls',async()=>{
 let f=nativeFixture({present:true});await assert.rejects(()=>f.native.change(target,'add'));assert.equal(f.calls.filter(x=>x.method==='POST').length,0);
 f=nativeFixture({config:{...cfg,write_enabled:false}});await assert.rejects(()=>f.native.change(target,'add'));assert.equal(f.calls.length,0);
});
test('missing provider receipt or failed effective read after add is uncertain, never blindly retried',async()=>{
 for(const change of [{missingReceipt:true},{effective:{Low:0}},{pageEffective:{Low:0}}]){
  const f=nativeFixture({change});await assert.rejects(()=>f.native.change(target,'add'));assert.equal(f.calls.filter(x=>x.method==='POST').length,1);
 }
});
test('proof requires direct membership AND native effective read with exact immutable identity and receipt',async()=>{
 const entitlement={...target,status:'provisioned',managed_by:'mqa_workplace',provisioning_id:'provisioned',exact_write_receipt_id:receipt};
 const session={user_id:'staff',session_id:'session'},identity={...target,session_id:'session'};
 const f=nativeFixture({present:true});const a=createHomeProofAdapter({native:f.native,readEntitlement:async()=>entitlement,clock});
 assert.equal((await a.verifyActualHomeRead(session,identity,entitlement,HOME_SITE)).actual_access_verified,true);
 assert.equal(await a.verifyActualHomeRead(session,{...identity,object_id:tenant},entitlement,HOME_SITE),null);
 const absent=nativeFixture();const b=createHomeProofAdapter({native:absent.native,readEntitlement:async()=>entitlement,clock});
 assert.equal(await b.verifyActualHomeRead(session,identity,entitlement,HOME_SITE),null);
});

