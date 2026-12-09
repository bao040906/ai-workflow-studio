// @vitest-environment happy-dom
import {it,expect,vi} from 'vitest';
import {GoogleFlowDOMDriver, type FlowLiveRequest} from '../src/content/index';
it('tracks the generating tile through its final title change and excludes reference tiles',()=>{
 document.body.innerHTML='<flow-grid-tile-container aria-label="reference"><flow-image-tile><img src="https://flow.google.com/asb/reference"></flow-image-tile></flow-grid-tile-container>';
 const tracker:FlowLiveRequest={prompt:'AIWS reference test: exact input prompt',mediaType:'Image',baselineTiles:new Set(document.querySelectorAll('flow-grid-tile-container'))};
 const generated=document.createElement('flow-grid-tile-container');generated.setAttribute('aria-label','Automatic short title');generated.textContent='0%'+tracker.prompt;document.body.append(generated);
 const baseline=new Set(['https://flow.google.com/asb/reference']);
 expect(GoogleFlowDOMDriver.findNewMediaOutput(baseline,tracker.prompt,'Image',tracker)).toBeNull();
 generated.textContent='Completely renamed';generated.innerHTML+='<flow-image-tile><img src="https://flow.google.com/asb/generated"></flow-image-tile>';
 expect(GoogleFlowDOMDriver.findNewMediaOutput(baseline,tracker.prompt,'Image',tracker)?.url).toBe('https://flow.google.com/asb/generated');
});
it('does not turn a generated video thumbnail into a completed video URL',()=>{
 document.body.innerHTML='<flow-grid-tile-container>test video prompt<flow-video-tile><img src="https://flow.google.com/asb/thumbnail"></flow-video-tile></flow-grid-tile-container>';
 const tracker:FlowLiveRequest={prompt:'test video prompt',mediaType:'Video',baselineTiles:new Set()};
 expect(GoogleFlowDOMDriver.findNewMediaOutput(new Set(),tracker.prompt,'Video',tracker)).toBeNull();
});
it('recovers a uniquely new tile when Flow omits the prompt from its title',()=>{
 document.body.innerHTML='<flow-grid-tile-container aria-label="reference"><flow-image-tile><img src="https://flow.google.com/asb/reference"></flow-image-tile></flow-grid-tile-container>';
 const tracker:FlowLiveRequest={prompt:'long nail prompt omitted from tile title',mediaType:'Video',baselineTiles:new Set(document.querySelectorAll('flow-grid-tile-container'))};
 const tile=document.createElement('flow-grid-tile-container');tile.textContent='Generating 35%';tile.innerHTML+='<flow-video-tile><img src="https://flow.google.com/asb/preview"></flow-video-tile>';document.body.append(tile);
 expect(GoogleFlowDOMDriver.findNewGenerationTile(tracker)).toBe(tile);
 tracker.tile=tile;tile.innerHTML='<flow-video-tile><video src="https://flow.google.com/asb/final.mp4"></video></flow-video-tile>';
 expect(GoogleFlowDOMDriver.findNewMediaOutput(new Set(),tracker.prompt,'Video',tracker)?.url).toBe('https://flow.google.com/asb/final.mp4');
});
 it('tracks a new result when Flow reuses the existing grid tile element',()=>{
  document.body.innerHTML='<flow-grid-tile-container aria-label="temporary result"><flow-image-tile><img src="https://flow.google.com/asb/before"></flow-image-tile></flow-grid-tile-container>';
  const tile=document.querySelector('flow-grid-tile-container')!;
  const tracker:FlowLiveRequest={prompt:'prompt omitted from tile label',mediaType:'Image',baselineTiles:new Set([tile]),baselineMedia:new Set(['https://flow.google.com/asb/before'])};
  tile.querySelector('img')!.src='https://flow.google.com/asb/after';
  expect(GoogleFlowDOMDriver.findNewGenerationTile(tracker)).toBe(tile);
  expect(GoogleFlowDOMDriver.findNewMediaOutput(new Set(['https://flow.google.com/asb/before']),tracker.prompt,'Image',tracker)?.url).toBe('https://flow.google.com/asb/after');
 });
 it('does not resend an unconfirmed Flow draft or its references',async()=>{
  vi.resetModules();
  vi.useFakeTimers();
  let listener:any;
  vi.stubGlobal('chrome',{
   runtime:{
    onMessage:{addListener:(fn:any)=>{listener=fn;}},
    sendMessage:vi.fn().mockResolvedValue({success:true}),
   },
  });
  Object.defineProperty(window,'location',{value:{hostname:'flow.google.com',pathname:'/project/proj-idle'},configurable:true});
  document.body.innerHTML='<flow-base-prompt-box><textarea>idle prompt</textarea><button aria-label="Bắt đầu tạo">arrow_forward</button></flow-base-prompt-box>';
  const contentMod=await import('../src/content/index');
  const driverMod=await import('../src/providers/flow/flowV2Driver');
  const editor=document.querySelector('textarea')!;
  vi.spyOn(contentMod.GoogleFlowDOMDriver,'findEditor').mockReturnValue(editor as any);
  vi.spyOn(driverMod.FlowV2Driver,'wait').mockImplementation(async(read:any)=>read());
  vi.spyOn(driverMod.FlowV2Driver,'prepare').mockResolvedValue([]);
  const attach=vi.spyOn(driverMod.FlowV2Driver,'attachInputs').mockResolvedValue([{slot:'reference',index:0,src:'data:image/png;base64,aGVsbG8='}]);
  vi.spyOn(driverMod.FlowV2Driver,'assertFramesReady').mockImplementation(()=>{});
  vi.spyOn(driverMod.FlowV2Driver,'assertReferencesReady').mockImplementation(()=>{});
  vi.spyOn(driverMod.FlowV2Driver,'assertAttachedReceipts').mockImplementation(()=>{});
  vi.spyOn(driverMod.FlowV2Driver,'assertTrackedInputsReady').mockImplementation(()=>{throw Error('FLOW_REFERENCE_NOT_ATTACHED');});
  vi.spyOn(contentMod.GoogleFlowDOMDriver,'clearAndInsertPrompt').mockResolvedValue(true);
  vi.spyOn(contentMod.GoogleFlowDOMDriver,'submitAndConfirm').mockImplementation(async(_button:any,tracked:any,activate?:()=>Promise<void>)=>{await activate?.();tracked.submissionAck='unconfirmed';});
  const submitRes:any=await new Promise(resolve=>{
   listener({
    action:'SUBMIT_FLOW_PROMPT',
    payload:{tabId:5,jobId:'job-idle',itemId:'item-idle',prompt:'idle prompt',mediaType:'Image',model:'current-image',refMedia:[{id:'ref-1',name:'reference.png',mimeType:'image/png',base64:'aGVsbG8='}]},
   },{},resolve);
  });
  expect(submitRes.success).toBe(true);
  expect(submitRes.executionHandle).toBeDefined();
  await vi.advanceTimersByTimeAsync(35_000);
  const midPollRes:any=await new Promise(resolve=>{
   listener({action:'POLL_FLOW_RESULT',payload:{handle:submitRes.executionHandle}},{},resolve);
  });
  expect(midPollRes.state).toBe('running');
  expect(midPollRes.stage).toBeUndefined();
  await vi.advanceTimersByTimeAsync(56_000);
  const retryRes:any=await new Promise(resolve=>{
   listener({action:'POLL_FLOW_RESULT',payload:{handle:submitRes.executionHandle}},{},resolve);
  });
  expect(retryRes.state).toBe('needs_reconciliation');
  expect(retryRes.errorCode).toBe('FLOW_SUBMISSION_UNCERTAIN');
  expect(chrome.runtime.sendMessage).toHaveBeenCalledWith({action:'FLOW_ACTIVATE_GENERATE',payload:{projectId:'proj-idle'}});
  await vi.advanceTimersByTimeAsync(91_000);
  const pollRes:any=await new Promise(resolve=>{
   listener({action:'POLL_FLOW_RESULT',payload:{handle:submitRes.executionHandle}},{},resolve);
  });
  expect(pollRes.state).toBe('needs_reconciliation');
  expect(pollRes.errorCode).toBe('FLOW_SUBMISSION_UNCERTAIN');
  expect(pollRes.error).toContain('does not prove the request was rejected');
  expect(attach).toHaveBeenCalledTimes(1);
  expect(vi.mocked(chrome.runtime.sendMessage).mock.calls.filter((call:any[])=>call[0]?.action==='FLOW_ACTIVATE_GENERATE')).toHaveLength(1);
  vi.useRealTimers();
  vi.unstubAllGlobals();
 });
it('treats a blank composer after Generate as possibly consumed and never reattaches its image',async()=>{
 vi.resetModules();vi.useFakeTimers();let listener:any;
 const sendMessage=vi.fn().mockResolvedValue({success:true});
 vi.stubGlobal('chrome',{runtime:{onMessage:{addListener:(fn:any)=>{listener=fn;},removeListener:vi.fn()},sendMessage}});
 Object.defineProperty(window,'location',{value:{hostname:'flow.google.com',pathname:'/project/proj-repair'},configurable:true});
 document.body.innerHTML='<flow-base-prompt-box><textarea>repair prompt</textarea><button aria-label="Bắt đầu tạo">arrow_forward</button></flow-base-prompt-box>';
 const content=await import('../src/content/index');const driver=await import('../src/providers/flow/flowV2Driver');
 const editor=document.querySelector('textarea')!;
 vi.spyOn(content.GoogleFlowDOMDriver,'findEditor').mockReturnValue(editor as any);
 vi.spyOn(content.GoogleFlowDOMDriver,'ensurePrompt').mockImplementation(async(prompt:string)=>{editor.value=prompt;return {repaired:true};});
 vi.spyOn(driver.FlowV2Driver,'wait').mockImplementation(async(read:any)=>read());
 vi.spyOn(driver.FlowV2Driver,'prepare').mockResolvedValue([]);
 vi.spyOn(driver.FlowV2Driver,'assertFramesReady').mockImplementation(()=>{});
 vi.spyOn(driver.FlowV2Driver,'assertReferencesReady').mockImplementation(()=>{});
 vi.spyOn(driver.FlowV2Driver,'assertAttachedReceipts').mockImplementation(()=>{});
 vi.spyOn(driver.FlowV2Driver,'assertTrackedInputsReady').mockImplementation(()=>{throw Error('FLOW_REFERENCE_NOT_ATTACHED');});
 const attach=vi.spyOn(driver.FlowV2Driver,'attachInputs').mockResolvedValue([{slot:'reference'}]);
 vi.spyOn(content.GoogleFlowDOMDriver,'clearAndInsertPrompt').mockImplementation(async(_e:any,prompt:string)=>{editor.value=prompt;return true;});
 vi.spyOn(content.GoogleFlowDOMDriver,'submitAndConfirm').mockImplementation(async(_button:any,tracked:any,activate?:()=>Promise<void>)=>{await activate?.();tracked.submissionAck='unconfirmed';});
 const reference={id:'ref-1',name:'reference.png',mimeType:'image/png',base64:'aGVsbG8='};
 const submitted:any=await new Promise(resolve=>listener({action:'SUBMIT_FLOW_PROMPT',payload:{tabId:5,jobId:'repair-job',itemId:'repair-item',prompt:'repair prompt',mediaType:'Image',model:'current-image',refMedia:[reference]}},{},resolve));
 const attachCallsBeforePoll=attach.mock.calls.length;
 editor.value='';
 await vi.advanceTimersByTimeAsync(91_000);
 const result:any=await new Promise(resolve=>listener({action:'POLL_FLOW_RESULT',payload:{handle:submitted.executionHandle}},{},resolve));
 expect(result.state).toBe('needs_reconciliation');expect(result.errorCode).toBe('FLOW_SUBMISSION_ACK_WITHOUT_RESULT');
 expect(attach).toHaveBeenCalledTimes(attachCallsBeforePoll);
 expect(editor.value).toBe('');
 expect(sendMessage.mock.calls.filter((call:any[])=>call[0]?.action==='FLOW_ACTIVATE_GENERATE')).toHaveLength(1);
 vi.useRealTimers();vi.unstubAllGlobals();
});
it('does not resend missing composer inputs after Flow acknowledged Generate',async()=>{
 vi.resetModules();vi.useFakeTimers();let listener:any;
 const sendMessage=vi.fn().mockResolvedValue({success:true});
 vi.stubGlobal('chrome',{runtime:{onMessage:{addListener:(fn:any)=>{listener=fn;},removeListener:vi.fn()},sendMessage}});
 Object.defineProperty(window,'location',{value:{hostname:'flow.google.com',pathname:'/project/proj-accepted'},configurable:true});
 document.body.innerHTML='<flow-base-prompt-box><textarea>accepted prompt</textarea><button aria-label="Bắt đầu tạo">arrow_forward</button></flow-base-prompt-box>';
 const content=await import('../src/content/index');const driver=await import('../src/providers/flow/flowV2Driver');
 const editor=document.querySelector('textarea')!;
 vi.spyOn(content.GoogleFlowDOMDriver,'findEditor').mockReturnValue(editor as any);
 vi.spyOn(driver.FlowV2Driver,'wait').mockImplementation(async(read:any)=>read());
 vi.spyOn(driver.FlowV2Driver,'prepare').mockResolvedValue([]);
 vi.spyOn(driver.FlowV2Driver,'assertFramesReady').mockImplementation(()=>{});
 vi.spyOn(driver.FlowV2Driver,'assertReferencesReady').mockImplementation(()=>{});
 vi.spyOn(driver.FlowV2Driver,'assertAttachedReceipts').mockImplementation(()=>{});
 vi.spyOn(driver.FlowV2Driver,'assertTrackedInputsReady').mockImplementation(()=>{throw Error('FLOW_REFERENCE_NOT_ATTACHED');});
 const attach=vi.spyOn(driver.FlowV2Driver,'attachInputs').mockResolvedValue([]);
 vi.spyOn(content.GoogleFlowDOMDriver,'clearAndInsertPrompt').mockResolvedValue(true);
 vi.spyOn(content.GoogleFlowDOMDriver,'submitAndConfirm').mockImplementation(async(_button:any,tracked:any,activate?:()=>Promise<void>)=>{await activate?.();tracked.submissionAck='generate_disabled';});
 const submitted:any=await new Promise(resolve=>listener({action:'SUBMIT_FLOW_PROMPT',payload:{tabId:5,jobId:'accepted-job',itemId:'accepted-item',prompt:'accepted prompt',mediaType:'Image',model:'current-image',refMedia:[{id:'ref-2',base64:'aGVsbG8=',mimeType:'image/png'}]}},{},resolve));
 const attachCallsBeforePoll=attach.mock.calls.length;
 editor.value='';await vi.advanceTimersByTimeAsync(91_000);
 const result:any=await new Promise(resolve=>listener({action:'POLL_FLOW_RESULT',payload:{handle:submitted.executionHandle}},{},resolve));
 expect(result.state).toBe('needs_reconciliation');expect(result.errorCode).toBe('FLOW_SUBMISSION_ACK_WITHOUT_RESULT');
 expect(attach).toHaveBeenCalledTimes(attachCallsBeforePoll);
 expect(sendMessage.mock.calls.filter((call:any[])=>call[0]?.action==='FLOW_ACTIVATE_GENERATE')).toHaveLength(1);
 vi.useRealTimers();vi.unstubAllGlobals();
});
