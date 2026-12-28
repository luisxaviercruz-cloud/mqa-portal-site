// Generates a LOCAL, review-only candidate from the exact inspected current production source.
// Never uploads the full Worker, enables a feature flag, provisions SharePoint, or deploys anything.
// Usage: node prepare-workplace-worker-STAGING.mjs <verified-worker.js> <new-private-directory>
import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const EXPECTED_SHA='8a7f4d1b0b279139af8f3722662a50c5f34ecfeb656e1387275cd60fdd85ffd3';
const modules=['workplace-access-policy.mjs','workplace-navigation-policy.mjs','workplace-session-identity.mjs','workplace-live-schema.mjs','workplace-approval-admin.mjs','workplace-membership-plan.mjs','workplace-sharepoint-connector.mjs','workplace-home-provisioning.mjs','workplace-home-review.mjs','workplace-lifecycle-preview.mjs'];
const matchOnce=(src,anchor,sub)=>{
 if(src.split(anchor).length!==2)throw Error('Verified source anchor changed; stop and inspect current version');
 return src.replace(anchor,sub);
};
export function constructCandidate(original){
 if(createHash('sha256').update(original).digest('hex')!==EXPECTED_SHA)throw Error('Production source hash changed; re-verify before preparing candidate');
 let src=original;
 src=matchOnce(src,'    token: rawToken,\n    expires_at: expiresAt','    token: rawToken,\n    expires_at: expiresAt,\n    session_id: sessionId');
 src=matchOnce(src,'return {tenant_id:tenant,object_id:claims.oid};','return {tenant_id:tenant,object_id:claims.oid,expires_at:new Date(claims.exp*1000).toISOString()};');
 src=matchOnce(src,'    const session=await createSession(env,link.id);\n    return reply({ok:true,session_token:session.token,expires_at:session.expires_at,user:',
 `    const session=await createSession(env,link.id);
    // Staging-only: attach a proof to the new, existing Portal session after verified Microsoft sign-in.
    // Failure must not disrupt the existing sign-in workflow or grant Workplace access.
    if(env.MQA_WORKPLACE_STAGE_ENABLED==='true'){
      try{await bindLiveMicrosoftSession({env,session:{session_id:session.session_id,user_id:link.id},identity});}
      catch{console.warn('Workplace identity proof unavailable');}
    }
    return reply({ok:true,session_token:session.token,expires_at:session.expires_at,user:`);
 const routerAnchor="    if (url.pathname.startsWith('/access-api/')) {";
 src=matchOnce(src,routerAnchor,`    // Separate, temporary read-only diagnostic; no employee flags or staged database tables needed.
    if(env.MQA_WORKPLACE_CONNECTION_CHECK_ENABLED==='true' && url.pathname==='/access-api/workplace-admin/connection-check'){
      const res=await handleWorkplaceConnectionCheck(request,{env,getSessionUser,getUserRoles});
      const headers=new Headers(corsHeaders(request));headers.set('Cache-Control','private, no-store');
      headers.set('Vary','Origin, Authorization, Cookie');headers.set('Content-Type','application/json; charset=utf-8');
      return new Response(res.body,{status:res.status,headers});
    }
    // Independently gated, read-only executive self-check; never enable employee automation here.
    if(url.pathname==='/access-api/workplace-admin/pilot-readiness'){
      const res=await handleWorkplacePilotReadiness(request,{env,getSessionUser,getUserRoles});
      const headers=new Headers(corsHeaders(request));headers.set('Cache-Control','private, no-store');
      headers.set('Vary','Origin, Authorization, Cookie');headers.set('Content-Type','application/json; charset=utf-8');
      return new Response(res.body,{status:res.status,headers});
    }
    // Read-only lifecycle preview, independent from all employee automation.
    if(url.pathname==='/access-api/workplace-admin/lifecycle-preview'){
      const res=await handleWorkplaceLifecyclePreview(request,{env,getSessionUser,getUserRoles});
      const headers=new Headers(corsHeaders(request));headers.set('Cache-Control','private, no-store');
      headers.set('Vary','Origin, Authorization, Cookie');headers.set('Content-Type','application/json; charset=utf-8');
      return new Response(res.body,{status:res.status,headers});
    }
    if(env.MQA_WORKPLACE_STAGE_ENABLED==='true' &&
       ['/access-api/workplace-admin','/access-api/workplace-admin/employee','/access-api/workplace-admin/home-review','/access-api/workplace-admin/requests','/access-api/workplace-admin/decision'].includes(url.pathname)){
      const res=await handleWorkplaceApprovalAdmin(request,{env,getSessionUser,getUserRoles});
      const headers=new Headers(corsHeaders(request));headers.set('Cache-Control','private, no-store');
      headers.set('Vary','Origin, Authorization, Cookie');headers.set('Content-Type','application/json; charset=utf-8');
      return new Response(res.body,{status:res.status,headers});
    }
    // Disabled by default: no new production paths/permission changes when absent.
    if(env.MQA_WORKPLACE_STAGE_ENABLED==='true' &&
       ['/access-api/workplace-resources','/access-api/my-workplaces','/access-api/my-workplace-navigation'].includes(url.pathname)){
      try {
        const services=createLiveWorkplaceServices({env,getSessionUser,
          canViewHomeResource:async session=>(await getUserRoles(env,session.user_id)).some(r=>
            ['ceo','coo','administrator','system_administrator'].includes(String(r).toLowerCase().replace(/[\\s-]+/g,'_'))),
          sharePoint:createConfiguredHomeProof(env) // Read verification only, independently default-off. No automatic memberships.
        });
        const res=url.pathname==='/access-api/my-workplace-navigation'
          ?await handleWorkplaceNavigation(request,services)
          :await handleWorkplaceAccess(request,services);
        const headers=new Headers(corsHeaders(request));headers.set('Cache-Control','private, no-store');
        headers.set('Vary','Origin, Authorization, Cookie');
        return new Response(res.body,{status:res.status,headers});
      }catch{return json(request,{ok:false,error:'Workplace service unavailable'},503);}
    }
`+routerAnchor);
 const imports="import {createLiveWorkplaceServices,bindLiveMicrosoftSession} from './workplace-live-schema.mjs';\n"+
 "import {createConfiguredHomeProof} from './workplace-home-provisioning.mjs';\n"+
 "import {handleWorkplaceApprovalAdmin,handleWorkplaceConnectionCheck,handleWorkplacePilotReadiness,handleWorkplaceLifecyclePreview} from './workplace-approval-admin.mjs';\n"+
 "import {handleWorkplaceAccess} from './workplace-access-policy.mjs';\n"+
 "import {handleWorkplaceNavigation} from './workplace-navigation-policy.mjs';\n";
 return imports+src;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
 const [input,out]=process.argv.slice(2);if(!input||!out)throw Error('Verified original source path and new private directory required');
 const candidate=constructCandidate(await readFile(input,'utf8'));
 await mkdir(out,{mode:0o700}); // refuses to overwrite existing folder
 await writeFile(join(out,'worker.mjs'),candidate,{flag:'wx',mode:0o600});
 for(const name of modules)await copyFile(fileURLToPath(new URL(name,import.meta.url)),join(out,name));
 console.log('Private staging candidate generated. No deployment, binding writes, or production migration.');
}
