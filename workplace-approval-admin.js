/* Existing MQA+ Admin / SharePoint Workplace panel. No new authentication or permission grants. */
(function(root){
 'use strict';
 const PATH='/access-api/workplace-admin';
 const actions={paid_confirm:'Confirm paid employment',scope_confirm:'Approve department workspace',paid_revoke:'Revoke paid approval and all managed workspaces',scope_revoke:'Revoke a workspace approval'};
 const labels={executive:'Executive Hub',coalition:'Collective Action Group',volunteers:'Volunteers Journey Hub',hr:'HR Services',sponsorship:'Sponsorship','latin-pride':'Latin Pride Project','volunteer-support':'Volunteer Support',wellness:'Wellness & Fitness'};
 const text=(tag,value,cls)=>{const el=document.createElement(tag);el.textContent=value;if(cls)el.className=cls;return el;};
 const option=(value,label)=>{const e=document.createElement('option');e.value=value;e.textContent=label;return e;};
 const name=p=>[p.first_name,p.last_name].filter(Boolean).join(' ')||p.id;
 const select=(el,items,placeholder)=>{el.replaceChildren(option('',placeholder),...items.map(a=>option(a.value,a.label)));};
 const field=(form,key)=>form.elements.namedItem(key);
 function mount(call){
  const panel=document.getElementById('workplace-approval-panel');
  if(!panel)return {refresh:()=>{}};
  const status=panel.querySelector('[role=status]'),form=panel.querySelector('form'),review=panel.querySelector('#workplace-request-list'),refresh=panel.querySelector('#workplace-approval-refresh');
  const employee=field(form,'subject_user_id'),kind=field(form,'kind'),assignment=field(form,'assignment_id'),resource=field(form,'resource_id'),prior=field(form,'target_approval_id'),confirm=field(form,'confirmed');
  const homeReview=panel.querySelector('#workplace-home-review'),homeStatus=panel.querySelector('#workplace-home-review-status'),homeList=panel.querySelector('#workplace-home-review-list');
  const check=panel.querySelector('#workplace-connection-check'),checkStatus=panel.querySelector('#workplace-connection-result');
  if(check&&checkStatus)check.addEventListener('click',async()=>{
   check.disabled=true;checkStatus.textContent='Checking the existing Home Site from Cloudflare…';
   try{
    const r=(await call(PATH+'/connection-check'))?.connection_check;
    if(r?.source!=='worker_native_metadata'||r.verified!==true||r.employee_access_enabled!==false)throw Error('Not verified');
    checkStatus.textContent='Connection and Home Site Read group verified. No employee permissions changed. Welcome page: '+r.home_page_path+'; Read mask: '+r.read_high+' / '+r.read_low+'.';
   }catch{checkStatus.textContent='Connection check unavailable or unverified. No access changes were made by this check; verify the automation flags separately.';}
   finally{check.disabled=false;}
  });
  const homeStates={
   manual_review:['Manual review required','Uncertain native outcome. Reconcile before any retry.','#a72836'],
   pending_remove:['Removal pending','Recorded operation is unresolved. Do not retry automatically.','#a72836'],
   pending_add:['Addition pending','Recorded operation is unresolved. Do not retry automatically.','#a36c13'],
   recorded_conditions_changed:['Recorded conditions changed','Prior grant may need review. Verify native membership and current approvals separately.','#a72836'],
   paid_approval_recorded:['Paid approval recorded','No current managed grant recorded. Native access not checked.','#a36c13'],
   recorded_provisioned:['Prior grant recorded','Previous provisioning result only; current native access not checked.','#176b45'],
   recorded_revoked:['Prior revocation recorded','Previous removal result only; independent access is not assessed.','#655a6b']
  };
  async function loadHomeReview(){
   if(!homeReview||!homeStatus||!homeList)return;
   homeReview.hidden=false;homeList.replaceChildren();homeStatus.textContent='Checking Home Site review records…';
   try{
    const r=(await call(PATH+'/home-review'))?.home_review;
    if(r?.source!=='portal_ledger_only'||r.native_access_verified!==false||!Array.isArray(r.records)||!Number.isSafeInteger(r.total)||r.total<r.records.length||r.records.length>100||r.records.some(x=>!Object.hasOwn(homeStates,x.state)))throw Error('Unverified review');
    homeStatus.textContent=r.total===0?'No managed Home Site review records. This does not mean nobody has SharePoint access.':
     'Showing '+r.records.length+' of '+r.total+' recorded employees, with unresolved operations first.';
    for(const record of r.records){
     const [label,detail,color]=homeStates[record.state];
     const card=text('article','','request-card');card.style.borderLeft='4px solid '+color;
     card.append(text('strong',name({...record,id:record.user_id})),text('p',label,'muted'),text('p',detail),text('small','Last recorded: '+(record.recorded_at||'Unknown'),'muted'));
     homeList.append(card);
    }
   }catch{homeList.replaceChildren();homeStatus.textContent='Review records unavailable. No current access can be inferred.';}
  }
  let data=null,busy=false,selected=null,selectionVersion=0;
  const group=(el,visible)=>{el.closest('label').hidden=!visible;el.disabled=!visible;el.required=visible;};
  function renderTargets(){
   const p=selected?.id===employee.value?selected:null,k=kind.value,scope=k==='scope_confirm',rev=k?.endsWith('_revoke'),grant=k?.endsWith('_confirm');
   group(assignment,grant);group(resource,scope);group(prior,rev);
   select(assignment,(p?.assignments||[]).map(a=>({value:a.assignment_id,label:[a.position_code,a.department_id||'Organization-wide'].join(' · ')})),'Choose approved role assignment');
   select(resource,(data?.resources||[]).map(x=>({value:x,label:labels[x]||x})),'Choose workspace');
   select(prior,k==='paid_revoke'&&p?.paid?[{value:p.paid.id,label:'Current paid-employment approval'}]:k==='scope_revoke'?(p?.scopes||[]).map(s=>({value:s.id,label:labels[s.resource_id]||s.resource_id})):[],'Choose managed approval');
   panel.querySelector('#workplace-approval-guidance').textContent=k==='paid_revoke'?'Revokes the paid and all managed workspace approvals. Native SharePoint removal is not connected.':k==='scope_confirm'?'Choose the exact approved role/department assignment that needs this site. An independent executive must confirm that business need.':'Approval registers eligibility only; actual SharePoint access must be provisioned and verified separately.';
   confirm.checked=false;
  }
  function renderRequests(){
   review.replaceChildren();
   if(!data.requests.length){review.append(text('p','No workplace requests recorded.','muted'));return}
   for(const q of data.requests){
    const card=text('article','','request-card');
    card.append(text('strong',name(q)+' — '+(actions[q.kind]||q.kind)),text('p',[q.status.toUpperCase(),q.position_code,q.department_id,labels[q.resource_id],q.requested_at].filter(Boolean).join(' · '),'muted'),text('p',q.reason));
    if(q.status==='pending'&&data.can_review&&q.requested_by!==data.current_user_id&&q.subject_user_id!==data.current_user_id){
     for(const decision of ['approved','rejected']){
      const button=text('button',decision==='approved'?'Approve':'Reject');button.type='button';
      button.addEventListener('click',async()=>{
       if(busy)return;
       if(!window.confirm((decision==='approved'?'Approve':'Reject')+' this exact request for '+name(q)+'? This will not change native SharePoint permissions.'))return;
       busy=true;button.disabled=true;status.textContent='Recording independent executive decision…';
       try{await call(PATH+'/decision','POST',{request_id:q.id,decision,confirmed:true});status.textContent='Decision recorded.';busy=false;await load('Decision recorded.');}
       catch(e){status.textContent=e.message;busy=false;button.disabled=false;}
      });card.append(button,document.createTextNode(' '));
     }
    }else if(q.status==='pending'){card.append(text('p','Awaiting a different independent executive.','muted'));}
    review.append(card);
   }
  }
  async function load(prefix=''){
   if(busy)return;busy=true;refresh.disabled=true;form.hidden=true;review.replaceChildren();
   if(homeReview){homeReview.hidden=true;homeList?.replaceChildren();}
   status.textContent='Checking secure Workplace approval service…';selectionVersion++;selected=null;form.querySelector('button[type=submit]').disabled=false;
   try{
    const result=await call(PATH);
    if(!result||result.ok!==true||result.native_provisioning!=='not_connected')throw Error('Unexpected service configuration');
    data=result;selected=null;selectionVersion++;
    if(!data.can_request){status.textContent='Executive approval controls are restricted to CEO/COO. SharePoint permissions are unchanged.';return}
    select(employee,data.people.filter(p=>p.id!==data.current_user_id).map(p=>({value:p.id,label:name(p)})),'Choose employee');
    select(kind,Object.entries(actions).map(([value,label])=>({value,label})),'Choose access action');
    form.hidden=false;renderTargets();renderRequests();
    status.textContent=(prefix?prefix+' ':'')+'Approval service available. Native SharePoint provisioning is not connected.';
    await loadHomeReview();
   }catch(_){data=null;status.textContent='Workplace approval service is not enabled or could not be verified. No access changes are available.';}
   finally{busy=false;refresh.disabled=false;}
  }
  employee.addEventListener('change',async()=>{
   selected=null;renderTargets();const version=++selectionVersion,userId=employee.value;
   if(!userId)return;
   const submit=form.querySelector('button[type=submit]');submit.disabled=true;
   status.textContent='Verifying employee role and existing managed approvals…';
   try{const result=await call(PATH+'/employee?user_id='+encodeURIComponent(userId));
    if(version!==selectionVersion)return;
    if(result.employee?.id!==userId)throw Error('Employee record mismatch');
    selected=result.employee;renderTargets();status.textContent='Employee record verified. Select the action and exact role or approval.';
   }catch(e){if(version===selectionVersion)status.textContent='Could not verify employee: '+e.message;}
   finally{if(version===selectionVersion)submit.disabled=false;}
  });kind.addEventListener('change',renderTargets);
  refresh.addEventListener('click',()=>load());
  form.addEventListener('submit',async e=>{
   e.preventDefault();if(busy||!data?.can_request||selected?.id!==employee.value)return;
   const submit=form.querySelector('button[type=submit]'),body={subject_user_id:employee.value,kind:kind.value,reason:field(form,'reason').value,confirmed:confirm.checked};
   if(!assignment.disabled)body.assignment_id=assignment.value;
   if(!resource.disabled)body.resource_id=resource.value;
   if(!prior.disabled)body.target_approval_id=prior.value;
   busy=true;submit.disabled=true;status.textContent='Submitting for independent executive review…';
   try{await call(PATH+'/requests','POST',body);form.reset();busy=false;await load('Request submitted.');}
   catch(e){status.textContent=e.message;busy=false;}finally{submit.disabled=false;}
  });
  return {refresh:load};
 }
 root.MQAWorkplaceApprovalAdmin=Object.freeze({mount});
})(window);
