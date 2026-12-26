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
