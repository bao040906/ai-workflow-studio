import {it,expect,vi} from 'vitest';
import {FlowAdapter, sanitizeForLog} from '../src/providers/flowAdapter';
it('finds the ready project even when the first Flow tab is the home page',async()=>{
 vi.stubGlobal('chrome',{tabs:{query:vi.fn().mockResolvedValue([{id:1},{id:2}]),sendMessage:vi.fn().mockImplementation(async(id)=>id===2?{projectId:'p',editorPresent:true}:{editorPresent:false})}});
 try{expect((await new FlowAdapter().getStatus()).ready).toBe(true);}finally{vi.unstubAllGlobals();}
});
it('preserves content script connection diagnostics instead of falsely blaming login',async()=>{
 vi.stubGlobal('chrome',{tabs:{query:vi.fn().mockResolvedValue([{id:1}]),sendMessage:vi.fn().mockRejectedValue(Error('Receiving end does not exist'))}});
 try{const result=await new FlowAdapter().submit({jobId:'j',itemId:'i',prompt:'test',mediaType:'Image',model:'current-image'});expect(result.errorCode).toBe('FLOW_CONNECTION_NOT_READY');expect(result.userActionPrompt).toContain('Reload the Google Flow tab');expect(result.userActionPrompt).not.toContain('sign in');}finally{vi.unstubAllGlobals();}
});
it('distinguishes a localhost preview from the installed extension runtime',async()=>{
 vi.stubGlobal('chrome',{});try{expect((await new FlowAdapter().getStatus()).errorCode).toBe('FLOW_RUNTIME_UNAVAILABLE');}finally{vi.unstubAllGlobals();}
});
it('reconnects a missing receiver once without submitting generation',async()=>{
 const send=vi.fn().mockRejectedValueOnce(Error('Could not establish connection. Receiving end does not exist.')).mockResolvedValue({projectId:'p',editorPresent:true});
 const inject=vi.fn().mockResolvedValue([]);
 vi.stubGlobal('chrome',{tabs:{query:vi.fn().mockResolvedValue([{id:17}]),sendMessage:send},scripting:{executeScript:inject}});
 try{expect((await new FlowAdapter().getStatus()).ready).toBe(true);expect(inject).toHaveBeenCalledTimes(1);expect(inject).toHaveBeenCalledWith({target:{tabId:17},files:['content.js']});expect(send.mock.calls.map(c=>c[1].action)).toEqual(['CHECK_STATUS','CHECK_STATUS']);}finally{vi.unstubAllGlobals();}
});
it('never reinjects into an already connected project',async()=>{
 const inject=vi.fn();vi.stubGlobal('chrome',{tabs:{query:vi.fn().mockResolvedValue([{id:17}]),sendMessage:vi.fn().mockResolvedValue({projectId:'p',editorPresent:true})},scripting:{executeScript:inject}});
 try{expect((await new FlowAdapter().getStatus()).ready).toBe(true);expect(inject).not.toHaveBeenCalled();}finally{vi.unstubAllGlobals();}
});
it('surfaces site access rejection without claiming readiness or submitting',async()=>{
 const send=vi.fn().mockRejectedValue(Error('Receiving end does not exist'));
 vi.stubGlobal('chrome',{tabs:{query:vi.fn().mockResolvedValue([{id:17}]),sendMessage:send},scripting:{executeScript:vi.fn().mockRejectedValue(Error('Cannot access contents of url: site access denied'))}});
 try{const result=await new FlowAdapter().getStatus();expect(result.ready).toBe(false);expect(result.details).toContain('site access denied');expect(send).toHaveBeenCalledTimes(1);}finally{vi.unstubAllGlobals();}
});

it('preserves uncertain submission instead of falling through to tab not found',async()=>{
 const send=vi.fn().mockResolvedValueOnce({projectId:'p',editorPresent:true}).mockResolvedValueOnce({success:false,state:'needs_reconciliation',errorCode:'FLOW_SUBMISSION_UNCERTAIN',error:'FLOW_TIMEOUT: submission acknowledgement'});
 vi.stubGlobal('chrome',{tabs:{query:vi.fn().mockResolvedValue([{id:17}]),sendMessage:send}});
 try{const result=await new FlowAdapter().submit({jobId:'j',itemId:'i',prompt:'test',mediaType:'Image',model:'current-image'});expect(result.state).toBe('needs_reconciliation');expect(result.errorCode).toBe('FLOW_SUBMISSION_UNCERTAIN');expect(result.error).toContain('submission acknowledgement');expect(send).toHaveBeenCalledTimes(2);}finally{vi.unstubAllGlobals();}
});

it('reloads and retries one Flow submission only after confirmed non-acceptance',async()=>{
 const handle={tabId:17,projectId:'p',jobId:'j',itemId:'i',resultIdentifier:'flow_j_i'};
 const send=vi.fn(async(_id:number,message:any)=>{
  if(message.action==='CHECK_STATUS')return {projectId:'p',editorPresent:true};
  if(send.mock.calls.filter(([,m])=>m.action==='SUBMIT_FLOW_PROMPT').length===1)return {success:false,state:'needs_user_action',errorCode:'FLOW_SUBMISSION_NOT_ACCEPTED',error:'unchanged draft'};
  return {success:true,state:'running',executionHandle:handle};
 });
 const tab={id:17,url:'https://flow.google.com/project/p',status:'complete',active:true};
 const reload=vi.fn().mockResolvedValue(undefined);
 vi.stubGlobal('chrome',{tabs:{query:vi.fn().mockResolvedValue([tab]),get:vi.fn().mockResolvedValue(tab),reload,sendMessage:send}});
 try{
  const result=await new FlowAdapter().submit({jobId:'j',itemId:'i',prompt:'test',mediaType:'Image',model:'current-image'});
  expect(result).toMatchObject({success:true,state:'running',executionHandle:handle});
  expect(reload).toHaveBeenCalledTimes(1);
  expect(send.mock.calls.filter(([,m])=>m.action==='SUBMIT_FLOW_PROMPT')).toHaveLength(2);
 }finally{vi.unstubAllGlobals();}
});

it('defers external reference fetching until the Flow picker is ready',async()=>{
 const fetchSpy=vi.fn(async()=>{throw TypeError('Failed to fetch');});
 vi.stubGlobal('fetch',fetchSpy);
 const send=vi.fn().mockResolvedValueOnce({projectId:'p',editorPresent:true}).mockResolvedValueOnce({success:false,state:'needs_user_action',errorCode:'FLOW_REFERENCE_FETCH_FAILED',error:'FLOW_REFERENCE_FETCH_FAILED: Failed to fetch'});
 vi.stubGlobal('chrome',{tabs:{query:vi.fn().mockResolvedValue([{id:17}]),sendMessage:send}});
 try{
  const result=await new FlowAdapter().submit({jobId:'j',itemId:'i',prompt:'test',mediaType:'Image',model:'current-image',refMedia:[{id:'ext',type:'image',url:'https://cdn.example.com/missing.png'}]});
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(send.mock.calls[1][1].payload.refMedia[0].url).toBe('https://cdn.example.com/missing.png');
  expect(result.success).toBe(false);
  expect(result.stage).toBe('normalize');
  expect(result.errorCode).toBe('FLOW_REFERENCE_FETCH_FAILED');
  expect(result.error).toContain('Failed to fetch');
 }finally{vi.unstubAllGlobals();}
});

it('passes Flow /asb/ reference to content script without calling fetch() and preserves Flow picker stage on missing asset',async()=>{
 const fetchSpy=vi.fn();
 const send=vi.fn()
  .mockResolvedValueOnce({projectId:'p',editorPresent:true})
  .mockResolvedValueOnce({success:false,state:'needs_user_action',errorCode:'FLOW_LIBRARY_ASSET_NOT_FOUND',error:'FLOW_LIBRARY_ASSET_NOT_FOUND: generated Flow image is no longer in the open project library.'});
 vi.stubGlobal('fetch',fetchSpy);
 vi.stubGlobal('chrome',{tabs:{query:vi.fn().mockResolvedValue([{id:17}]),sendMessage:send}});
 try{
  const result=await new FlowAdapter().submit({jobId:'j',itemId:'i',prompt:'test',mediaType:'Image',model:'current-image',refMedia:[{id:'asb-1',type:'image',url:'https://flow.google.com/asb/nail-1=s512-rw'}]});
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledTimes(2);
  expect(send.mock.calls[1][1].payload.refMedia[0].url).toBe('https://flow.google.com/asb/nail-1=s512-rw');
  expect(result.stage).toBe('Flow picker');
  expect(result.errorCode).toBe('FLOW_LIBRARY_ASSET_NOT_FOUND');
 }finally{vi.unstubAllGlobals();}
});

it('recovers the submitted Flow handle from CHECK_STATUS without polling inside submit',async()=>{
 const recovered={tabId:17,projectId:'p',jobId:'j',itemId:'i',resultIdentifier:'snap_recovered'};
 const send=vi.fn()
  .mockResolvedValueOnce({projectId:'p',editorPresent:true})
  .mockResolvedValueOnce({success:true,state:'running'})
  .mockResolvedValueOnce({projectId:'p',editorPresent:true,hasActiveTask:true,executionHandle:recovered});
 vi.stubGlobal('chrome',{tabs:{query:vi.fn().mockResolvedValue([{id:17}]),sendMessage:send}});
 try{
  const result=await new FlowAdapter().submit({jobId:'j',itemId:'i',prompt:'test',mediaType:'Image',model:'current-image'});
  expect(result.success).toBe(true);
  expect(result.state).toBe('running');
  expect(result.executionHandle).toMatchObject(recovered);
  expect(send.mock.calls.map(c=>c[1].action)).toEqual(['CHECK_STATUS','SUBMIT_FLOW_PROMPT','CHECK_STATUS']);
 }finally{vi.unstubAllGlobals();}
});

it('returns the Flow handle without waiting for the generation result',async()=>{
 const handle={tabId:17,projectId:'p',jobId:'j',itemId:'i',resultIdentifier:'snap_1'};
 const send=vi.fn(async (_tabId:number,message:any)=>{
  if(message.action==='CHECK_STATUS')return {projectId:'p',editorPresent:true};
  if(message.action==='SUBMIT_FLOW_PROMPT')return {success:true,state:'running',executionHandle:handle};
  if(message.action==='POLL_FLOW_RESULT')return new Promise(()=>{});
 });
 vi.stubGlobal('chrome',{tabs:{query:vi.fn().mockResolvedValue([{id:17}]),sendMessage:send}});
 try{
  const result=await new FlowAdapter().submit({jobId:'j',itemId:'i',prompt:'test',mediaType:'Image',model:'current-image'});
  expect(result).toMatchObject({success:true,state:'running',executionHandle:handle});
  expect(send.mock.calls.map(c=>c[1].action)).toEqual(['CHECK_STATUS','SUBMIT_FLOW_PROMPT']);
 }finally{vi.unstubAllGlobals();}
});

it('redacts prompt, base64 and tokens from structured logs',()=>{
 const redacted=sanitizeForLog({prompt:'Long secret manicure prompt',base64:'AAAA_SECRET_BASE64',token:'tok_123',nested:{dataUrl:'data:image/png;base64,iVBORw0KGgo='},url:'https://flow.google.com/asb/ok'});
 expect(redacted.prompt).toContain('REDACTED');
 expect(redacted.base64).toContain('REDACTED');
 expect(redacted.token).toContain('REDACTED');
 expect(redacted.nested.dataUrl).toContain('REDACTED_DATA_URL');
 expect(redacted.url).toBe('https://flow.google.com/asb/ok');
});

it('reconnects once when content receiver disconnects right before SUBMIT_FLOW_PROMPT without duplicate submit',async()=>{
 const send=vi.fn()
  .mockResolvedValueOnce({projectId:'p',editorPresent:true})
  .mockRejectedValueOnce(Error('Could not establish connection. Receiving end does not exist.'))
  .mockResolvedValueOnce({projectId:'p',editorPresent:true})
  .mockResolvedValueOnce({success:true,state:'running',executionHandle:{tabId:17,projectId:'p',jobId:'j',itemId:'i',resultIdentifier:'snap_1'}})
  .mockResolvedValueOnce({success:true,state:'running'});
 const inject=vi.fn().mockResolvedValue([]);
 vi.stubGlobal('chrome',{tabs:{query:vi.fn().mockResolvedValue([{id:17}]),sendMessage:send},scripting:{executeScript:inject}});
 try{
  const result=await new FlowAdapter().submit({jobId:'j',itemId:'i',prompt:'test',mediaType:'Image',model:'current-image'});
  expect(result.success).toBe(true);
  expect(result.state).toBe('running');
  expect(result.executionHandle?.resultIdentifier).toBe('snap_1');
  expect(inject).toHaveBeenCalledTimes(1);
 }finally{vi.unstubAllGlobals();}
});

it('marks stale or closed Flow tab during polling as needs_reconciliation without auto-retry',async()=>{
 vi.stubGlobal('chrome',{tabs:{sendMessage:vi.fn().mockRejectedValue(Error('No tab with id: 999'))}});
 try{
  const result=await new FlowAdapter().getJobStatus({tabId:999,projectId:'p',jobId:'j',itemId:'i',resultIdentifier:'snap_1'});
  expect(result.success).toBe(false);
  expect(result.state).toBe('needs_reconciliation');
  expect(result.errorCode).toBe('FLOW_TAB_UNREACHABLE');
  expect(result.stage).toBe('content-script');
 }finally{vi.unstubAllGlobals();}
});

it('handles bridge disconnect and delayed bridge timeout safely (needs_reconciliation on timeout)',async()=>{
 // 1. Bridge disconnected in Canvas web context (no chrome.tabs)
 vi.stubGlobal('chrome',{runtime:{sendMessage:vi.fn().mockRejectedValue(Error('FLOW_EXTENSION_NOT_CONNECTED: reload AI Workflow Studio'))}});
 try{
  vi.stubGlobal('location',{search:'?aiwsExtensionId=ext123'});
  const disconnected=await new FlowAdapter().submit({jobId:'j',itemId:'i',prompt:'test',mediaType:'Image',model:'current-image'});
  expect(disconnected.success).toBe(false);
  expect(disconnected.state).toBe('needs_user_action');
  expect(disconnected.errorCode).toBe('FLOW_EXTENSION_NOT_CONNECTED');
  expect(disconnected.stage).toBe('bridge');
 }finally{vi.unstubAllGlobals();}

 // 2. Bridge timeout during FLOW_WEB_SUBMIT must transition to needs_reconciliation (never auto-retry)
 vi.stubGlobal('chrome',{runtime:{sendMessage:vi.fn().mockRejectedValue(Error('FLOW_BRIDGE_TIMEOUT: Canvas bridge timed out'))}});
 try{
  vi.stubGlobal('location',{search:'?aiwsExtensionId=ext123'});
  const timedOut=await new FlowAdapter().submit({jobId:'j',itemId:'i',prompt:'test',mediaType:'Image',model:'current-image'});
  expect(timedOut.success).toBe(false);
  expect(timedOut.state).toBe('needs_reconciliation');
  expect(timedOut.errorCode).toBe('FLOW_BRIDGE_TIMEOUT');
  expect(timedOut.stage).toBe('bridge');
 }finally{vi.unstubAllGlobals();}
});

it('serializes 3 parallel Flow branch submissions on the same tab without mixing reference images or duplicating prompts',async()=>{
 const activeTabs=new Set<number>();
 let maxOverlap=0;
 const delivered:Array<{jobId:string;itemId:string;prompt:string;refUrl:string}>=[];

 const send=vi.fn(async(tabId:number,msg:any)=>{
  if(msg.action==='CHECK_STATUS')return {projectId:'41f3e679',editorPresent:true};
  if(msg.action==='SUBMIT_FLOW_PROMPT'){
   activeTabs.add(tabId);
   maxOverlap=Math.max(maxOverlap,activeTabs.size);
   await new Promise(r=>setTimeout(r,20));
   delivered.push({
    jobId:msg.payload.jobId,
    itemId:msg.payload.itemId,
    prompt:msg.payload.prompt,
    refUrl:msg.payload.refMedia?.[0]?.url||'',
   });
   activeTabs.delete(tabId);
   return {success:true,state:'running',executionHandle:{tabId,projectId:'41f3e679',jobId:msg.payload.jobId,itemId:msg.payload.itemId,resultIdentifier:'snap_'+msg.payload.itemId}};
  }
  if(msg.action==='POLL_FLOW_RESULT')return {success:true,state:'running'};
  return {};
 });

 vi.stubGlobal('chrome',{tabs:{query:vi.fn().mockResolvedValue([{id:17,active:true}]),sendMessage:send}});
 try{
  const adapter=new FlowAdapter();
  const branches=[1,2,3].map(n=>adapter.submit({
   jobId:`branch-job-${n}`,
   itemId:`branch-item-${n}`,
   prompt:`Branch prompt ${n}`,
   mediaType:'Image',
   model:'current-image',
   refMedia:[{id:`ref-${n}`,type:'image',url:`https://flow.google.com/asb/asset-${n}`}],
   options:{nodeId:`node-${n}`},
  }));
  const results=await Promise.all(branches);
  expect(results.every(r=>r.success)).toBe(true);
  expect(maxOverlap).toBe(1);
  expect(delivered).toHaveLength(3);
  expect(delivered.map(d=>d.refUrl)).toEqual([
   'https://flow.google.com/asb/asset-1',
   'https://flow.google.com/asb/asset-2',
   'https://flow.google.com/asb/asset-3',
  ]);
  expect(new Set(delivered.map(d=>d.jobId)).size).toBe(3);
 }finally{vi.unstubAllGlobals();}
});

it('keeps a Flow node running after submit uncertainty until the original task returns an image',async()=>{
 vi.useFakeTimers();
 const {WorkflowEngine}=await import('../src/workflows/engine');
 const {providerRegistry}=await import('../src/providers/registry');
 const adapter=providerRegistry.get('flow');
 const handle={tabId:17,projectId:'p1',jobId:'job',itemId:'item',resultIdentifier:'result'};
 const submit=vi.spyOn(adapter,'submit').mockResolvedValue({success:false,state:'needs_reconciliation',errorCode:'FLOW_BRIDGE_TIMEOUT',executionHandle:handle});
 const poll=vi.spyOn(adapter,'getJobStatus')
  .mockResolvedValueOnce({success:false,state:'needs_reconciliation',errorCode:'FLOW_SUBMISSION_ACK_WITHOUT_RESULT',executionHandle:handle})
  .mockResolvedValueOnce({success:true,state:'completed',outputs:[{id:'image',url:'https://flow.google.com/asb/new.png',mimeType:'image/png'}],executionHandle:handle});
 try{
  const wf:any={id:'wf-uncertain',name:'Flow recovery',version:1,nodes:[{id:'n1',type:'universal',position:{x:0,y:0},data:{type:'flow_generate',label:'Flow',enabled:true,config:{prompt:'test',mediaType:'Image'}}}],edges:[]};
  const statuses:Record<string,string>={};
  const run=WorkflowEngine.execute(wf,(id,st)=>{statuses[id]=st;});
  await vi.advanceTimersByTimeAsync(5000);
  expect(statuses.n1).toBe('running');
  await vi.advanceTimersByTimeAsync(5000);
  await run;
  expect(submit).toHaveBeenCalledTimes(1);
  expect(poll).toHaveBeenCalledTimes(2);
  expect(statuses.n1).toBe('completed');
 }finally{submit.mockRestore();poll.mockRestore();vi.useRealTimers();}
});

it('recovers the active Flow handle after a Canvas submit timeout without resending',async()=>{
 vi.useFakeTimers();
 const {WorkflowEngine}=await import('../src/workflows/engine');
 const {providerRegistry}=await import('../src/providers/registry');
 const adapter=providerRegistry.get('flow');
 const handle={tabId:17,projectId:'p1',resultIdentifier:'result'} as any;
 const submit=vi.spyOn(adapter,'submit').mockImplementation(async(req:any)=>{handle.jobId=req.jobId;handle.itemId=req.itemId;return {success:false,state:'needs_reconciliation',errorCode:'FLOW_BRIDGE_TIMEOUT'};});
 const status=vi.spyOn(adapter,'getStatus').mockImplementation(async()=>({ready:true,authenticated:true,executionHandle:handle} as any));
 const poll=vi.spyOn(adapter,'getJobStatus').mockResolvedValue({success:true,state:'completed',outputs:[{id:'image',url:'https://flow.google.com/asb/recovered.png',mimeType:'image/png'}],executionHandle:handle});
 try{
  const wf:any={id:'wf-timeout',name:'Flow bridge timeout',version:1,nodes:[{id:'n1',type:'universal',position:{x:0,y:0},data:{type:'flow_generate',label:'Flow',enabled:true,config:{prompt:'test',mediaType:'Image'}}}],edges:[]};
  const statuses:Record<string,string>={};
  const run=WorkflowEngine.execute(wf,(id,st)=>{statuses[id]=st;});
  await vi.advanceTimersByTimeAsync(5000);
  await run;
  expect(status).toHaveBeenCalledTimes(1);
  expect(submit).toHaveBeenCalledTimes(1);
  expect(poll).toHaveBeenCalledTimes(1);
  expect(statuses.n1).toBe('completed');
 }finally{submit.mockRestore();status.mockRestore();poll.mockRestore();vi.useRealTimers();}
});

it('marks Flow node failed and skips downstream when output URL/MIME is invalid',async()=>{
 const {WorkflowEngine}=await import('../src/workflows/engine');
 const {providerRegistry}=await import('../src/providers/registry');
 const spy=vi.spyOn(providerRegistry.get('flow'),'submit').mockResolvedValue({
  success:true,
  state:'completed',
  outputs:[{id:'bad',url:'data:text/html,<html>login</html>',mimeType:'text/html'}],
 });
 try{
  const wf:any={
   id:'wf-bad-out',name:'Bad Output Test',version:1,
   nodes:[
    {id:'n1',type:'universal',position:{x:0,y:0},data:{type:'flow_generate',label:'Flow',enabled:true,config:{prompt:'test',mediaType:'Image'}}},
    {id:'n2',type:'universal',position:{x:200,y:0},data:{type:'output',label:'Out',enabled:true,config:{}}},
   ],
   edges:[{id:'e1',source:'n1',sourceHandle:'output',target:'n2',targetHandle:'input'}],
  };
  const statuses:Record<string,string>={};
  await WorkflowEngine.execute(wf,(id,st)=>{statuses[id]=st;});
  expect(statuses.n1).toBe('failed');
  expect(statuses.n2).toBe('skipped');
 }finally{spy.mockRestore();}
});

it('reconciles FLOW_PROJECT_BUSY by polling the prior handle and submits once when prior finishes',async()=>{
 vi.useFakeTimers();
 const {WorkflowEngine}=await import('../src/workflows/engine');
 const {providerRegistry}=await import('../src/providers/registry');
 const adapter=providerRegistry.get('flow');
 const priorHandle={tabId:17,projectId:'p1',jobId:'prev-job',itemId:'prev-item',resultIdentifier:'prev-res'};
 const submitSpy=vi.spyOn(adapter,'submit')
  .mockResolvedValueOnce({
   success:false,
   state:'needs_reconciliation',
   errorCode:'FLOW_PROJECT_BUSY',
   stage:'submit',
   error:'[submit] Flow task prev-job/prev-item is still being tracked.',
   executionHandle:priorHandle,
  })
  .mockResolvedValueOnce({
   success:true,
   state:'completed',
   outputs:[{id:'out-1',url:'https://flow.google.com/asb/new-ok.png',mimeType:'image/png'}],
  });
 const pollSpy=vi.spyOn(adapter,'getJobStatus')
  .mockResolvedValueOnce({success:true,state:'running',executionHandle:priorHandle})
  .mockResolvedValueOnce({
  success:true,
  state:'completed',
  outputs:[{id:'prev-out',url:'https://flow.google.com/asb/prev.png',mimeType:'image/png'}],
  executionHandle:priorHandle,
  });
 try{
  const wf:any={
   id:'wf-busy-ok',name:'Busy Reconcile OK',version:1,
   nodes:[{id:'n1',type:'universal',position:{x:0,y:0},data:{type:'flow_generate',label:'Flow',enabled:true,config:{prompt:'test',mediaType:'Image'}}}],
   edges:[],
  };
  const statuses:Record<string,string>={};
  const execution=WorkflowEngine.execute(wf,(id,st)=>{statuses[id]=st;});
  await vi.advanceTimersByTimeAsync(0);
  expect(pollSpy).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(4999);
  expect(pollSpy).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  await execution;
  expect(pollSpy).toHaveBeenCalledTimes(2);
  expect(pollSpy).toHaveBeenCalledWith(priorHandle);
  expect(submitSpy).toHaveBeenCalledTimes(2);
  expect(statuses.n1).toBe('completed');
 }finally{submitSpy.mockRestore();pollSpy.mockRestore();vi.useRealTimers();}
});

it('does not resubmit when FLOW_PROJECT_BUSY prior task remains needs_reconciliation',async()=>{
 const {WorkflowEngine}=await import('../src/workflows/engine');
 const {providerRegistry}=await import('../src/providers/registry');
 const adapter=providerRegistry.get('flow');
 const priorHandle={tabId:17,projectId:'p1',jobId:'prev-job',itemId:'prev-item',resultIdentifier:'prev-res'};
 const submitSpy=vi.spyOn(adapter,'submit').mockResolvedValueOnce({
  success:false,
  state:'needs_reconciliation',
  errorCode:'FLOW_PROJECT_BUSY',
  stage:'submit',
  error:'[submit] Flow task prev-job/prev-item is still being tracked.',
  executionHandle:priorHandle,
 });
 const pollSpy=vi.spyOn(adapter,'getJobStatus').mockResolvedValueOnce({
  success:false,
  state:'needs_reconciliation',
  errorCode:'FLOW_SUBMISSION_NOT_OBSERVED',
  error:'No active Flow generation tile observed.',
  executionHandle:priorHandle,
 });
 try{
  const wf:any={
   id:'wf-busy-stuck',name:'Busy Reconcile Stuck',version:1,
   nodes:[{id:'n1',type:'universal',position:{x:0,y:0},data:{type:'flow_generate',label:'Flow',enabled:true,config:{prompt:'test',mediaType:'Image'}}}],
   edges:[],
  };
  const statuses:Record<string,string>={};
  await WorkflowEngine.execute(wf,(id,st)=>{statuses[id]=st;});
  expect(pollSpy).toHaveBeenCalledTimes(1);
  expect(submitSpy).toHaveBeenCalledTimes(1);
  expect(statuses.n1).toBe('failed');
 }finally{submitSpy.mockRestore();pollSpy.mockRestore();}
});

it('does not double-prefix [submit] when content script or bridge already includes a stage tag',async()=>{
 const {FlowAdapter}=await import('../src/providers/flowAdapter');
 vi.stubGlobal('chrome',{
  tabs:{
   query:vi.fn().mockResolvedValue([{id:17,active:true}]),
   sendMessage:vi.fn().mockImplementation(async(_tabId:number,msg:any)=>{
    if(msg.action==='CHECK_STATUS')return {projectId:'p1',editorPresent:true};
    if(msg.action==='SUBMIT_FLOW_PROMPT'){
     return {
      success:false,
      state:'needs_reconciliation',
      errorCode:'FLOW_PROJECT_BUSY',
      error:'[submit] Flow task already running',
      executionHandle:{tabId:17,projectId:'p1',jobId:'j1',itemId:'i1',resultIdentifier:'r1'},
     };
    }
    return {};
   }),
  },
 });
 try{
  const adapter=new FlowAdapter();
  const res=await adapter.submit({jobId:'j2',itemId:'i2',prompt:'hello',mediaType:'Image',model:'current-image'});
  expect(res.error).toBe('[submit] Flow task already running');
  expect(res.error).not.toContain('[submit] [submit]');
 }finally{vi.unstubAllGlobals();}
});

it('keeps polling on transient FLOW_POLL_TIMEOUT and runs 3 video branches sequentially without duplicate submit',async()=>{
 vi.useFakeTimers();
 const {WorkflowEngine}=await import('../src/workflows/engine');
 const {providerRegistry}=await import('../src/providers/registry');
 const adapter=providerRegistry.get('flow');
 const submittedNodes:string[]=[];
 const pollCounts:Record<string,number>={};

 const submitSpy=vi.spyOn(adapter,'submit').mockImplementation(async(req:any)=>{
  const nodeId=req.options?.nodeId||'unknown';
  submittedNodes.push(nodeId);
  return {
   success:true,
   state:'running',
   executionHandle:{tabId:17,projectId:'p1',jobId:req.jobId,itemId:req.itemId,resultIdentifier:`res_${nodeId}`},
  };
 });

 const pollSpy=vi.spyOn(adapter,'getJobStatus').mockImplementation(async(handle:any)=>{
  const key=handle.resultIdentifier;
  pollCounts[key]=(pollCounts[key]||0)+1;
  if(key==='res_v1' && pollCounts[key]===1){
   return {
    success:false,
    state:'needs_reconciliation',
    errorCode:'FLOW_POLL_TIMEOUT',
    stage:'bridge',
    error:'[bridge] FLOW_POLL_TIMEOUT: Canvas bridge timed out waiting for Flow poll response.',
    executionHandle:handle,
   };
  }
  return {
   success:true,
   state:'completed',
   outputs:[{id:`out_${key}`,url:`https://flow.google.com/asb/${key}.mp4`,mimeType:'video/mp4'}],
   executionHandle:handle,
  };
 });

 try{
  const wf:any={
   id:'wf-3-video',name:'3 Branch Video Poll Timeout',version:1,
   nodes:[
    {id:'v1',type:'universal',position:{x:0,y:0},data:{type:'flow_generate',label:'V1',enabled:true,config:{nodeId:'v1',prompt:'v1',mediaType:'Video'}}},
    {id:'v2',type:'universal',position:{x:0,y:100},data:{type:'flow_generate',label:'V2',enabled:true,config:{nodeId:'v2',prompt:'v2',mediaType:'Video'}}},
    {id:'v3',type:'universal',position:{x:0,y:200},data:{type:'flow_generate',label:'V3',enabled:true,config:{nodeId:'v3',prompt:'v3',mediaType:'Video'}}},
   ],
   edges:[],
  };
  const statuses:Record<string,string>={};
  const execPromise=WorkflowEngine.execute(wf,(id,st)=>{statuses[id]=st;});
  await vi.runAllTimersAsync();
  await execPromise;
  expect(submittedNodes).toEqual(['v1','v2','v3']);
  expect(pollCounts.res_v1).toBe(2);
  expect(statuses).toEqual({v1:'completed',v2:'completed',v3:'completed'});
 }finally{
  submitSpy.mockRestore();
  pollSpy.mockRestore();
  vi.useRealTimers();
 }
});

it('distinguishes FLOW_POLL_TIMEOUT from real tab close (FLOW_TAB_UNREACHABLE) and bridge disconnect',async()=>{
 const {FlowAdapter}=await import('../src/providers/flowAdapter');
 const adapter=new FlowAdapter();
 const handle={tabId:17,projectId:'p1',jobId:'j1',itemId:'i1',resultIdentifier:'r1'};

 vi.stubGlobal('chrome',{
  tabs:{
   get:vi.fn().mockResolvedValue({id:17,url:'https://flow.google.com/project/p1'}),
   sendMessage:vi.fn().mockRejectedValueOnce(new Error('FLOW_POLL_TIMEOUT: Canvas bridge timed out waiting for Flow poll response.')),
  },
 });
 try{
  const timeoutRes=await adapter.getJobStatus(handle);
  expect(timeoutRes.state).toBe('needs_reconciliation');
  expect(timeoutRes.errorCode).toBe('FLOW_POLL_TIMEOUT');
  expect(timeoutRes.stage).toBe('bridge');
  expect(timeoutRes.executionHandle).toEqual(handle);
 }finally{vi.unstubAllGlobals();}

 vi.stubGlobal('chrome',{
  tabs:{
   get:vi.fn().mockRejectedValueOnce(new Error('No tab with id: 17.')),
   sendMessage:vi.fn(),
  },
 });
 try{
  const closedRes=await adapter.getJobStatus(handle);
  expect(closedRes.state).toBe('needs_reconciliation');
  expect(closedRes.errorCode).toBe('FLOW_TAB_UNREACHABLE');
  expect(closedRes.stage).toBe('content-script');
 }finally{vi.unstubAllGlobals();}
});

it('binds to target projectId tab even when another Flow project tab is active, and rejects mismatched project/tab',async()=>{
 const {FlowAdapter}=await import('../src/providers/flowAdapter');
 const send=vi.fn().mockImplementation(async(tabId:number,msg:any)=>{
  if(msg.action==='CHECK_STATUS'){
   return tabId===101
    ?{projectId:'41f3e679-120a-48de-82c6-0f4fa9102af1',editorPresent:true}
    :{projectId:'682d3cfc-931e-4ff2-b125-96627be69812',editorPresent:true};
  }
  if(msg.action==='SUBMIT_FLOW_PROMPT'){
   return {success:true,state:'running',executionHandle:{tabId,projectId:'41f3e679-120a-48de-82c6-0f4fa9102af1',jobId:msg.payload.jobId,itemId:msg.payload.itemId,resultIdentifier:'r1'}};
  }
  return {};
 });
 vi.stubGlobal('chrome',{
  tabs:{
   query:vi.fn().mockResolvedValue([
    {id:101,active:false,url:'https://flow.google.com/project/41f3e679-120a-48de-82c6-0f4fa9102af1'},
    {id:202,active:true,url:'https://flow.google.com/project/682d3cfc-931e-4ff2-b125-96627be69812'},
   ]),
   get:vi.fn().mockImplementation(async(tabId:number)=>
    tabId===202
     ?{id:202,active:true,url:'https://flow.google.com/project/682d3cfc-931e-4ff2-b125-96627be69812'}
     :{id:101,active:false,url:'https://flow.google.com/project/41f3e679-120a-48de-82c6-0f4fa9102af1'}
   ),
   sendMessage:send,
  },
 });
 try{
  const adapter=new FlowAdapter();
  const ok=await adapter.submit({
   jobId:'j1',itemId:'i1',prompt:'p',mediaType:'Image',model:'current-image',
   options:{projectId:'41f3e679-120a-48de-82c6-0f4fa9102af1'},
  });
  expect(ok.success).toBe(true);
  expect(ok.executionHandle?.tabId).toBe(101);

  const wrongTab=await adapter.submit({
   jobId:'j2',itemId:'i2',prompt:'p',mediaType:'Image',model:'current-image',
   options:{projectId:'41f3e679-120a-48de-82c6-0f4fa9102af1',tabId:202},
  });
  expect(wrongTab.success).toBe(false);
  expect(wrongTab.errorCode).toBe('FLOW_PROJECT_CHANGED');
 }finally{vi.unstubAllGlobals();}
});

it('reuses completed upstream node output when running a single downstream node',async()=>{
 const {WorkflowEngine}=await import('../src/workflows/engine');
 const {providerRegistry}=await import('../src/providers/registry');
 const adapter=providerRegistry.get('flow');
 const submitSpy=vi.spyOn(adapter,'submit').mockResolvedValueOnce({
  success:true,
  state:'completed',
  outputs:[{id:'vid-1',url:'https://flow.google.com/asb/vid.mp4',mimeType:'video/mp4'}],
 });
 try{
  const wf:any={
   id:'wf-single-node',name:'Single Node Reuse',version:1,
   nodes:[
    {id:'img1',type:'universal',position:{x:0,y:0},data:{type:'flow_generate',label:'Img',enabled:true,status:'completed',result:'https://flow.google.com/asb/img.png',config:{prompt:'img',mediaType:'Image'}}},
    {id:'vid1',type:'universal',position:{x:200,y:0},data:{type:'flow_generate',label:'Vid',enabled:true,config:{prompt:'vid',mediaType:'Video'}}},
   ],
   edges:[{id:'e1',source:'img1',sourceHandle:'output',target:'vid1',targetHandle:'first_frame'}],
  };
  await WorkflowEngine.execute(wf,undefined,{onlyNodeId:'vid1',reuseCompletedUpstream:true});
  expect(submitSpy).toHaveBeenCalledTimes(1);
  expect(submitSpy.mock.calls[0][0].mediaType).toBe('Video');
  expect(submitSpy.mock.calls[0][0].options.autoDownload).toBe(false);
 }finally{submitSpy.mockRestore();}
});

it('returns FLOW_HOME_PAGE when only Flow home tab is open without a project',async()=>{
 const {FlowAdapter}=await import('../src/providers/flowAdapter');
 vi.stubGlobal('chrome',{
  tabs:{
   query:vi.fn().mockResolvedValue([{id:17,active:true,url:'https://flow.google.com/'}]),
   sendMessage:vi.fn().mockResolvedValue({projectId:null,editorPresent:false}),
  },
 });
 try{
  const status=await new FlowAdapter().getStatus();
  expect(status.ready).toBe(false);
  expect(status.authenticated).toBe(true);
  expect(status.errorCode).toBe('FLOW_HOME_PAGE');
 }finally{vi.unstubAllGlobals();}
});
