// STAGING — native SharePoint Online REST connector for the single existing Home Site.
// No directory-wide Graph permissions; no caller-selected URL, tenant, group, or principal.
// Only a private, approved worker/operator may construct this connector. No HTTP write route.
import {HOME_SITE} from './workplace-membership-plan.mjs';
const ROOT='https://mcultural.sharepoint.com';
const SITE_COLLECTION='01669a98-2dbd-4cc0-b2fc-c3ba69856c18';
const WEB='620c607e-2702-48b6-8f28-0106cd8f9713';
// SharePoint's actual group name has no plus sign; this does not change MQA+ branding.
export const HOME_GROUP_TITLE='MQA Paid Employees - Home Read';
const GUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const guid=v=>typeof v==='string'&&GUID.test(v);
const eq=(a,b)=>guid(a)&&guid(b)&&a.toLowerCase()===b.toLowerCase();
const integer=v=>Number.isSafeInteger(v)&&v>0&&v<=2147483647;
const pagePath=v=>typeof v==='string'&&/^\/SitePages\/[A-Za-z0-9][A-Za-z0-9 _.-]{0,150}\.aspx$/i.test(v)&&!v.includes('..');
const text=v=>typeof v==='string'&&v.length>0&&v.length<=300&&!/[\x00-\x1f\x7f]/.test(v);
const iso=clock=>new Date(clock()).toISOString();
const encoder=new TextEncoder();
const b64url=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
const encodeJson=value=>b64url(encoder.encode(JSON.stringify(value)));
const generic=()=>new Error('SharePoint connector unavailable or response unverified');
function pemBytes(pem){
 if(typeof pem!=='string')throw generic();
 const m=pem.trim().match(/^-----BEGIN PRIVATE KEY-----\s+([A-Za-z0-9+/=\s]+)\s+-----END PRIVATE KEY-----$/);
 if(!m)throw generic();
 return Uint8Array.from(atob(m[1].replace(/\s/g,'')),x=>x.charCodeAt(0));
}
async function boundedFetch(fetcher,url,options){
 const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),12000);
 try{return await fetcher(url,{...options,redirect:'error',signal:controller.signal});}
 catch{throw generic();}finally{clearTimeout(timeout);}
}
async function safeJson(res){
 if(!res.ok)throw generic();
 try{return await res.json();}catch{throw generic();}
}
/**
 * Microsoft certificate client assertion, PS256 / x5t#S256; only SharePoint scope.
 * Private PKCS#8 key must come from approved Worker secret storage. Never log it,
 * tokens, assertions, or raw provider errors. Token cached in closure only.
 */
export function createSharePointTokenProvider({tenantId,appId,certificateSha256,privateKeyPem,fetcher=fetch,clock=Date.now}){
 if(!guid(tenantId)||!guid(appId)||!/^[-_A-Za-z0-9]{43}$/.test(certificateSha256)||!privateKeyPem)throw generic();
 const endpoint='https://login.microsoftonline.com/'+tenantId+'/oauth2/v2.0/token';
 let token=null,expires=0,keyPromise=null,pending=null;
 return async function tokenForSharePoint(){
  if(token&&expires>clock()+30000)return token;
  if(pending)return pending;
  pending=(async()=>{
   try{
    keyPromise??=crypto.subtle.importKey('pkcs8',pemBytes(privateKeyPem),{name:'RSA-PSS',hash:'SHA-256'},false,['sign']);
    const issued=Math.floor(clock()/1000);
    const header=encodeJson({alg:'PS256',typ:'JWT','x5t#S256':certificateSha256});
    const claims=encodeJson({aud:endpoint,iss:appId,sub:appId,jti:crypto.randomUUID(),iat:issued,nbf:issued-5,exp:issued+300});
    const unsigned=header+'.'+claims;
    const sig=await crypto.subtle.sign({name:'RSA-PSS',saltLength:32},await keyPromise,encoder.encode(unsigned));
    const assertion=unsigned+'.'+b64url(sig);
    const form=new URLSearchParams({grant_type:'client_credentials',client_id:appId,scope:ROOT+'/.default',
     client_assertion_type:'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',client_assertion:assertion});
    const response=await boundedFetch(fetcher,endpoint,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:form.toString()});
    const body=await safeJson(response);
    if(typeof body.access_token!=='string'||!body.access_token||/[\s\x00-\x1f]/.test(body.access_token)||String(body.token_type).toLowerCase()!=='bearer'||
      !Number.isFinite(Number(body.expires_in))||Number(body.expires_in)<=30)throw generic();
    token=body.access_token;expires=clock()+Math.min(Number(body.expires_in),3600)*1000;
    return token;
   }catch{token=null;expires=0;throw generic();}
  })();
  try{return await pending;}finally{pending=null;}
 };
}
function unwrap(body){
 if(!body||typeof body!=='object')throw generic();
 return body.d??body;
}
function collection(body){
 const value=Array.isArray(body)?body:body?.results??body?.value;
 if(!Array.isArray(value)||body?.['@odata.nextLink']||body?.['odata.nextLink']||body?.__next)throw generic();
 return value;
}
// BasePermissions is a 64-bit mask (high/low unsigned 32-bit parts).
export function permissionMask(v){
 const word=x=>{
  if(typeof x==='string'&&/^\d{1,10}$/.test(x))x=Number(x);
  if(!Number.isInteger(x)||x<0||x>0xffffffff)throw generic();
  return BigInt(x);
 };
 return(word(v?.High)<<32n)|word(v?.Low);
}
const maskFor=kinds=>kinds.reduce((m,i)=>m|(1n<<BigInt(i-1)),0n);
// Native Web access must permit ViewListItems, Open and ViewPages.
const required=maskFor([1,17,18]);
// A conservative set of SharePoint standard Read capabilities, including read-only API
// navigation/user info, standard Read self-service site creation and personal alerts. No content editing or permission management.
const allowedRead=maskFor([1,6,7,13,17,18,23,28,37,38,40]);
const isReadOnly=mask=>(mask&required)===required&&(mask&~allowedRead)===0n;
function pathWith(path,query={}){
 const url=new URL(path,ROOT);
 if(url.origin!==ROOT||!url.pathname.startsWith('/_api/'))throw generic();
 for(const [k,v] of Object.entries(query))url.searchParams.set(k,v);
 return url.toString();
}
const authTarget=target=>target&&target.resource_id===HOME_SITE.resource_id&&target.site_id===HOME_SITE.site_id&&
 target.url===HOME_SITE.url&&target.permission==='read';
const homeProof=Object.freeze({...HOME_SITE,access_policy:'approved_paid_employee'});
// The repository is public. Store the administrator-reviewed identifiers in a
// server-only Worker setting, not source control. No request may supply this.
export function approvedHomeProvisioning(env){
 try{
  const v=JSON.parse(env.MQA_WORKPLACE_APPROVED_HOME_CONFIG);
  if(!v||Object.keys(v).sort().join(',')!=='app_id,group_id,owner_id,read_role_id,tenant_id'||
    !guid(v.tenant_id)||!guid(v.app_id)||!eq(v.tenant_id,env.MS_TENANT_ID)||
    !guid(env.MS_CLIENT_ID)||eq(v.app_id,env.MS_CLIENT_ID)||
    !integer(v.group_id)||!integer(v.owner_id)||v.read_role_id!==1073741826)return null;
  return Object.freeze(v);
 }catch{return null;}
}
// Shared native evidence collector. No member enumeration or permission mutations.
// All callers must supply a server-controlled GET implementation.
async function readVerifiedHomeFacts(request,{group_id,owner_id,read_role_id}){
 const base='/_api/web/sitegroups('+group_id+')';
 const [site,web,rootFolder,group,roles]=await Promise.all([
  request('/_api/site',{query:{'$select':'Id'}}),
  request('/_api/web',{query:{'$select':'Id,Url,ServerRelativeUrl,HasUniqueRoleAssignments'}}),
  request('/_api/web/rootfolder',{query:{'$select':'WelcomePage'}}),
  request(base,{query:{'$select':'Id,Title,AllowMembersEditMembership,AllowRequestToJoinLeave,AutoAcceptRequestToJoinLeave,Owner/Id','$expand':'Owner'}}),
  request('/_api/web/roleassignments/getbyprincipalid('+group_id+')',{query:{'$select':'PrincipalId,RoleDefinitionBindings/Id,RoleDefinitionBindings/RoleTypeKind,RoleDefinitionBindings/BasePermissions','$expand':'RoleDefinitionBindings'}})
 ]);
 const homePath='/'+String(rootFolder.WelcomePage).replace(/^\//,'');
 if(!eq(site.Id,SITE_COLLECTION)||!eq(web.Id,WEB)||!(web.Url===ROOT||web.Url===ROOT+'/')||web.ServerRelativeUrl!=='/'||
    web.HasUniqueRoleAssignments!==true||!pagePath(homePath)||group.Id!==group_id||group.Title!==HOME_GROUP_TITLE||
    group.Owner?.Id!==owner_id||group.AllowMembersEditMembership!==false||
    group.AllowRequestToJoinLeave!==false||group.AutoAcceptRequestToJoinLeave!==false||roles.PrincipalId!==group_id)throw generic();
 const bindings=collection(roles.RoleDefinitionBindings);
 if(bindings.length!==1||bindings[0].Id!==read_role_id||bindings[0].RoleTypeKind!==2)throw generic();
 const mask=permissionMask(bindings[0].BasePermissions);
 if(!isReadOnly(mask))throw generic();
 return {home_page_path:homePath,read_high:String(mask>>32n),read_low:String(mask&0xffffffffn)};
}
/** Operator-only bootstrap. Uses the approved app + tenant and five exact Home
 * GETs, never group members, employee records, arbitrary URLs or write requests.
 * May run before any runtime feature flag is enabled. Not an HTTP endpoint.
 * Returns only the safe pinned configuration evidence, never key/token/assertion.
 */
export async function probeAuthorizedHomeConnection(env,{fetcher=fetch,clock=Date.now}={}){
 const pinned=approvedHomeProvisioning(env);
 if(!pinned||!eq(env.MQA_WORKPLACE_SPO_TENANT_ID,pinned.tenant_id)||!eq(env.MQA_WORKPLACE_SPO_APP_ID,pinned.app_id))throw generic();
 const getToken=createSharePointTokenProvider({tenantId:pinned.tenant_id,appId:pinned.app_id,
  certificateSha256:env.MQA_WORKPLACE_SPO_CERT_SHA256,privateKeyPem:env.MQA_WORKPLACE_SPO_PRIVATE_KEY_PEM,fetcher,clock});
 const request=async(path,{query={}}={})=>{
  const auth=await getToken();
  const res=await boundedFetch(fetcher,pathWith(path,query),{method:'GET',headers:{Authorization:'Bearer '+auth,Accept:'application/json;odata=nometadata'}});
  return unwrap(await safeJson(res));
 };
 const facts=await readVerifiedHomeFacts(request,pinned);
 return Object.freeze({...homeProof,tenant_id:pinned.tenant_id,app_id:pinned.app_id,group_id:pinned.group_id,
  group_title:HOME_GROUP_TITLE,owner_id:pinned.owner_id,read_role_id:pinned.read_role_id,...facts,
  read_only_verified:true,owner_only_membership:true,self_join_disabled:true,observed_at:iso(clock)});
}
/**
 * Construct only with administrator-reviewed server config and exact existing group
 * settings. No group creation, arbitrary site calls, sharing, or direct ACL editing.
 * Readiness requires native root IDs, dedicated group owner/settings and exact
 * pinned role binding/mask. A role called "Read" alone is not evidence.
 */
export function createNativeHomeConnector({config,tokenForSharePoint,fetcher=fetch,clock=Date.now}){
 if(!authTarget(config)||config.enabled!==true||!guid(config.tenant_id)||!integer(config.group_id)||!integer(config.owner_id)||
    !integer(config.read_role_id)||!text(config.aad_issuer)||!pagePath(config.home_page_path)||config.exclusive_group_verified!==true||
    typeof tokenForSharePoint!=='function')throw generic();
 const expectedRole=permissionMask({High:config.read_high,Low:config.read_low});
 if(!isReadOnly(expectedRole))throw generic();
 const base='/_api/web/sitegroups('+config.group_id+')';
 const request=async(path,{query={},method='GET',body}={})=>{
  const auth=await tokenForSharePoint();
  if(typeof auth!=='string'||!auth||/\s/.test(auth))throw generic();
  const res=await boundedFetch(fetcher,pathWith(path,query),{method,headers:{Authorization:'Bearer '+auth,
   Accept:'application/json;odata=nometadata',...(body?{'Content-Type':'application/json;odata=verbose'}:{})},
   ...(body?{body:JSON.stringify(body)}:{})});
  if(!res.ok)throw generic();
  if(method==='POST'){
   const receipt=res.headers.get('SPRequestGuid')??res.headers.get('request-id');
   if(!guid(receipt))throw generic(); // uncertain write, never retry based on status alone
   return {request_id:receipt};
  }
  return unwrap(await safeJson(res));
 };
 async function inspectGroup(){
  const facts=await readVerifiedHomeFacts(request,config);
  if(facts.home_page_path!==config.home_page_path||
    permissionMask({High:facts.read_high,Low:facts.read_low})!==expectedRole)throw generic();
  return {...homeProof,tenant_id:config.tenant_id,group_id:config.group_id,
   integration_dedicated:true,read_only_verified:true,owner_only_membership:true,self_join_disabled:true,observed_at:iso(clock)};
 }
 function targetValid(t){return authTarget(t)&&eq(t.tenant_id,config.tenant_id)&&guid(t.object_id)&&text(t.user_id)&&integer(t.principal_id)&&t.group_id===config.group_id;}
 async function sitePrincipal(t){
  if(!targetValid(t))throw generic();
  // Never resolve from email or mutable display name. Use independently recorded
  // site-local ID and match the live AadObjectId to approved Microsoft oid.
  const u=await request('/_api/web/siteusers/getbyid('+t.principal_id+')',{query:{'$select':'Id,LoginName,PrincipalType,IsSiteAdmin,AadObjectId'}});
  if(u.Id!==t.principal_id||u.PrincipalType!==1||u.IsSiteAdmin!==false||!eq(u.AadObjectId?.NameId,t.object_id)||
    u.AadObjectId?.NameIdIssuer!==config.aad_issuer||!text(u.LoginName)||!u.LoginName.startsWith('i:0#.f|membership|'))throw generic();
  return u;
 }
 async function membership(t){
  await inspectGroup();
  const p=await sitePrincipal(t);
  const rows=collection(await request(base+'/users',{query:{'$filter':'Id eq '+t.principal_id,'$select':'Id,LoginName'}}));
  if(rows.length>1||(rows.length===1&&(rows[0].Id!==p.Id||rows[0].LoginName!==p.LoginName)))throw generic();
  return {...homeProof,user_id:t.user_id,tenant_id:t.tenant_id,object_id:t.object_id,principal_id:p.Id,
   group_id:config.group_id,present:rows.length===1,verified:true,observed_at:iso(clock)};
 }
 async function effectiveRead(t){
  const p=await sitePrincipal(t);
  const userAlias="'"+p.LoginName.replace(/'/g,"''")+"'";
  const [response,page]=await Promise.all([
   request('/_api/web/getUserEffectivePermissions(@u)',{query:{'@u':userAlias}}),
   request('/_api/web/GetFileByServerRelativePath(decodedurl=@p)/ListItemAllFields/getUserEffectivePermissions(@u)',{query:{'@p':"'"+config.home_page_path+"'",'@u':userAlias}})
  ]);
  const mask=permissionMask(response.GetUserEffectivePermissions??response);
  const pageMask=permissionMask(page.GetUserEffectivePermissions??page);
  const pageRequired=maskFor([1,6]);
  return (mask&required)===required&&(pageMask&pageRequired)===pageRequired;
 }
 // Pilot write methods are intentionally not called by any existing HTTP route.
 // They do not authenticate the operator: the internal lifecycle executor must
 // independently verify approval and lock an exact D1 operation before invoking.
 async function change(t,action){
  if(config.write_enabled!==true||!targetValid(t)||!['add','remove'].includes(action))throw generic();
  const observed=await membership(t);
  if(observed.present!==(action==='remove'))throw generic();
  const p=await sitePrincipal(t);
  // OAuth bearer authorization, never username/password, invitation, or reset.
  const changeResult=action==='add'?
    await request(base+'/users',{method:'POST',body:{__metadata:{type:'SP.User'},LoginName:p.LoginName}}):
    await request(base+'/users/removeById('+p.Id+')',{method:'POST'});
  const after=await membership(t);
  if(after.present!==(action==='add')||(action==='add'&&!await effectiveRead(t)))throw generic();
  return {verified:true,action,request_id:changeResult.request_id,observed_at:iso(clock),present:after.present};
 }
 return Object.freeze({inspectGroup,membership,effectiveRead,change});
}
/** Readiness/proof adapter for existing policy. No grant on flags; require a
 * verified managed receipt, current approval, current group, exact oid, native read.
 * No identity/PII or bearer material returned to the dashboard. */
export function createHomeProofAdapter({native,readEntitlement,clock=Date.now}){
 return {
  async verifyProvisioningReadiness(home){
   if(home?.resource_id!==HOME_SITE.resource_id||home.url!==HOME_SITE.url||home.permission!=='read')return false;
   try{return (await native.inspectGroup())?.read_only_verified===true;}catch{return false;}
  },
  async getManagedHomeEntitlement(userId){return readEntitlement(userId);},
  async verifyActualHomeRead(session,identity,entitlement,home){
   try{
    if(session?.user_id!==identity?.user_id||session?.user_id!==entitlement?.user_id||session?.session_id!==identity?.session_id||
     !eq(identity.tenant_id,entitlement?.tenant_id)||!eq(identity.object_id,entitlement?.object_id)||
     entitlement.status!=='provisioned'||entitlement.managed_by!=='mqa_workplace'||!guid(entitlement.exact_write_receipt_id)||
     home?.resource_id!==HOME_SITE.resource_id)return null;
    const fresh=await native.membership(entitlement);
    if(fresh.present!==true||fresh.verified!==true||!await native.effectiveRead(entitlement))return null;
    return {...homeProof,user_id:identity.user_id,tenant_id:identity.tenant_id,object_id:identity.object_id,
     provisioning_id:entitlement.provisioning_id,actual_access_verified:true,observed_at:iso(clock)};
   }catch{return null;}
  }
 };
}

