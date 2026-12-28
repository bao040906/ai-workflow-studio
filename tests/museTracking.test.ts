// @vitest-environment happy-dom
import {afterEach,it,expect,vi} from 'vitest';
import {bindMuseThread,museActivity,museMessageAccepted,museOutputMedia} from '../src/providers/museTracking';
import {MuseAdapter} from '../src/providers/museAdapter';
afterEach(()=>{document.body.innerHTML='';vi.unstubAllGlobals();});
it('binds a new-thread placeholder once the matching prompt is visible',()=>{
 expect(bindMuseThread('new','thread-123','Make a nail video','Make a nail video Working now')).toBe('thread-123');
 expect(bindMuseThread(undefined,'thread-123','Make a nail video','Make a nail video')).toBe('thread-123');
});
it('never follows an unrelated thread or binds one without prompt evidence',()=>{
 expect(()=>bindMuseThread('real-1','real-2','same prompt','same prompt')).toThrow('MUSE_THREAD_CHANGED');
 expect(()=>bindMuseThread('new','real-2','my prompt','another conversation')).toThrow('MUSE_THREAD_UNVERIFIED');
});
it('reports work from the active task row and ignores archived failures',()=>{
 document.body.innerHTML='<aside>Task failed yesterday</aside><div role="log">Make a nail video We are working</div><div data-task-id="current">Rendering final video<button aria-label="Stop task"></button></div>';
 expect(museActivity('Make a nail video')).toMatchObject({running:true,stage:'stitching',terminal:undefined});
});
it('recognizes explicit cancellation without interpreting the prompt or history as failure',()=>{
 document.body.innerHTML='<aside>Task failed</aside><div role="log">Make a nail video Your task was cancelled</div>';
 expect(museActivity('Make a nail video').terminal).toBe('cancelled');
 document.body.innerHTML='<aside>Task failed</aside><div role="log">Generate video, no text Please wait</div>';
 expect(museActivity('Generate video, no text')).toMatchObject({stage:'submitted',terminal:undefined});
});
it('preserves the real thread handle returned by poll on completion',async()=>{
 vi.stubGlobal('chrome',{tabs:{get:async()=>({url:'https://muse.ai/thread/real-1'}),sendMessage:async()=>({success:true,state:'completed',outputs:[{id:'x',url:'https://cdn.test/video.mp4',mimeType:'video/mp4'}],executionHandle:{tabId:1,resultIdentifier:'x',threadId:'real-1'}})}});
 const result=await new MuseAdapter().getJobStatus({tabId:1,resultIdentifier:'x',threadId:'new'});
 expect(result.executionHandle?.threadId).toBe('real-1');
});
it('never navigates away or submits another prompt while Muse reports an active task',async()=>{
 const update=vi.fn(),sendMessage=vi.fn().mockResolvedValue({ready:true,authenticated:true,busy:true});
 vi.stubGlobal('chrome',{tabs:{query:async()=>[{id:1,url:'https://muse.ai/thread/current'}],sendMessage,update}});
 const result=await new MuseAdapter().submit({jobId:'new-job',itemId:'new-item',prompt:'new request',mediaType:'Video',model:'spark-1.3'});
 expect(result.errorCode).toBe('MUSE_PROJECT_BUSY');expect(update).not.toHaveBeenCalled();
 expect(sendMessage.mock.calls.every(call=>call[1].action==='CHECK_MUSE_STATUS')).toBe(true);
});
it('follows new-to-real navigation and returns the new video without another Send',async()=>{
 vi.resetModules();window.location.href='https://muse.ai/thread/new';
 vi.stubGlobal('chrome',{runtime:{onMessage:{addListener:vi.fn(),removeListener:vi.fn()},sendMessage:vi.fn()}});
 document.body.innerHTML='<div role="log"></div><textarea aria-label="Message"></textarea><button aria-label="Send">Send</button>';
 let clicks=0;document.querySelector('button')!.onclick=()=>{clicks++;document.querySelector('[role="log"]')!.textContent='make this exact nail video';document.querySelector('textarea')!.value='';};
 const {handleContentMessage}=await import('../src/content/index');
 const send=(action:string,payload:any)=>new Promise<any>(resolve=>handleContentMessage({action,payload},{},resolve));
 const submitted=await send('SUBMIT_MUSE_PROMPT',{tabId:1,jobId:'m1',itemId:'i1',prompt:'make this exact nail video',mediaType:'Video'});
 const initial=await send('POLL_MUSE_RESULT',{handle:submitted.executionHandle});
 expect(initial.state).toBe('running');expect(initial.executionHandle.threadId).toBeUndefined();
 window.location.href='https://muse.ai/thread/real-123';
 const handle={...initial.executionHandle,threadId:'new'};
 document.body.insertAdjacentHTML('beforeend','<div data-task-id="active">Generating video<button aria-label="Stop task"></button></div>');
 const running=await send('POLL_MUSE_RESULT',{handle});
 expect(running).toMatchObject({state:'running',executionHandle:{threadId:'real-123'}});
 document.body.insertAdjacentHTML('beforeend','<video src="https://cdn.test/new-video.mp4"></video>');
 document.querySelector('[data-task-id]')!.remove();
 const status=await send('CHECK_MUSE_STATUS',{});expect(status.busy).toBe(false);
 const completed=await send('POLL_MUSE_RESULT',{handle:running.executionHandle});
 expect(completed).toMatchObject({state:'completed',outputs:[{url:'https://cdn.test/new-video.mp4'}]});expect(clicks).toBe(1);
});
it('does not mistake a previous identical prompt or finished video for a new submission',()=>{
 const old='make video Here is the old video';
 expect(museMessageAccepted(old,old,'make video','','thread-1','thread-1')).toBe(false);
 expect(museMessageAccepted(old,old+' still here','make video','make video','thread-1','thread-1')).toBe(false);
 expect(museMessageAccepted(old,old+' make video','make video','','thread-1','thread-1')).toBe(true);
});
it('reads nested source and download links after the current prompt, excluding old results',()=>{
 document.body.innerHTML='<main><a href="https://cdn.test/old.mp4">Old video</a><p>make this exact nail video</p><video><source src="https://cdn.test/new.webm" type="video/webm"></video><a download href="https://cdn.test/result.mp4">Download</a></main>';
 expect(museOutputMedia('make this exact nail video',new Set()).urls).toEqual(['https://cdn.test/new.webm','https://cdn.test/result.mp4']);
});
it('opens only the new duration preview and waits for its actual media source',()=>{
 document.body.innerHTML='<main><button id="old"><img src="https://cdn.test/old.jpg"><span>0:10</span></button><p>make this exact nail video</p><button id="new"><img src="https://cdn.test/new.jpg"><span>0:10</span></button></main>';
 const old=vi.fn(),current=vi.fn(()=>document.querySelector('main')!.insertAdjacentHTML('beforeend','<video><source src="https://cdn.test/final.mp4"></video>'));
 document.querySelector<HTMLButtonElement>('#old')!.onclick=old;document.querySelector<HTMLButtonElement>('#new')!.onclick=current;
 expect(museOutputMedia('make this exact nail video',new Set(),true)).toMatchObject({urls:[],opened:true});
 expect(old).not.toHaveBeenCalled();expect(current).toHaveBeenCalledTimes(1);
 expect(museOutputMedia('make this exact nail video',new Set()).urls).toEqual(['https://cdn.test/final.mp4']);
});
it('excludes pre-existing lazy players even when their source loads later',()=>{
 document.body.innerHTML='<p>make this exact nail video</p><video id="old"></video><video src="https://cdn.test/avatar.mp4" class="avatar"></video>';
 const old=document.querySelector('video')!;old.innerHTML='<source src="https://cdn.test/old-late.mp4">';
 expect(museOutputMedia('make this exact nail video',new Set(),false,new Set([old])).urls).toEqual([]);
});
it('releases a definitely unsent draft instead of waiting on the old test response',async()=>{
 vi.useFakeTimers();try{
 vi.resetModules();window.location.href='https://muse.ai/thread/previous-test';
 vi.stubGlobal('chrome',{runtime:{onMessage:{addListener:vi.fn(),removeListener:vi.fn()},sendMessage:vi.fn()}});
 document.body.innerHTML='<div role="log">make video Here is the old video</div><video src="https://cdn.test/old.mp4"></video><textarea aria-label="Message"></textarea><button aria-label="Send">Send</button>';
 const {handleContentMessage}=await import('../src/content/index');
 const send=(action:string,payload:any)=>new Promise<any>(resolve=>handleContentMessage({action,payload},{},resolve));
 const pending=send('SUBMIT_MUSE_PROMPT',{tabId:1,jobId:'unsent',itemId:'i',prompt:'make video',mediaType:'Video'});
 await vi.advanceTimersByTimeAsync(16000);
 expect(await pending).toMatchObject({success:false,state:'needs_user_action',errorCode:'MUSE_SUBMIT_NOT_ACCEPTED'});
 expect((await send('CHECK_MUSE_STATUS',{})).busy).toBe(false);
 }finally{vi.useRealTimers();}
});
