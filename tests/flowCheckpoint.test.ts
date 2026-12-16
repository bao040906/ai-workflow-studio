// @vitest-environment happy-dom
import {it,expect,vi,afterEach} from 'vitest';
afterEach(()=>{sessionStorage.clear();vi.unstubAllGlobals();vi.resetModules();});
it('recovers the completed result after extension reload in the same document without submitting',async()=>{
 Object.defineProperty(window,'location',{value:{hostname:'flow.google.com',pathname:'/project/p'},configurable:true});
 const handle={tabId:2,projectId:'p',jobId:'j',itemId:'i',resultIdentifier:'snap_j_i'};
 const completed={success:true,state:'completed',outputs:[{url:'https://flow.google.com/asb/new',mimeType:'image/png'}],handle};
 sessionStorage.setItem('aiws-flow-requests-v1',JSON.stringify({documentId:performance.timeOrigin,entries:[],completed:[[handle.resultIdentifier,completed]]}));
 const sendMessage=vi.fn();vi.stubGlobal('chrome',{runtime:{onMessage:{addListener:vi.fn(),removeListener:vi.fn()},sendMessage}});
 vi.resetModules();const {handleContentMessage}=await import('../src/content/index');
 const response=await new Promise(resolve=>handleContentMessage({action:'POLL_FLOW_RESULT',payload:{handle}},{},resolve));
 expect(response).toEqual(completed);expect(sendMessage).not.toHaveBeenCalled();
});
it('does not restore results from a different document',async()=>{
 Object.defineProperty(window,'location',{value:{hostname:'flow.google.com',pathname:'/project/p'},configurable:true});
 const handle={tabId:2,projectId:'p',jobId:'j',itemId:'i',resultIdentifier:'snap_j_i'};
 sessionStorage.setItem('aiws-flow-requests-v1',JSON.stringify({documentId:-1,entries:[],completed:[[handle.resultIdentifier,{success:true,state:'completed'}]]}));
 vi.stubGlobal('chrome',{runtime:{onMessage:{addListener:vi.fn(),removeListener:vi.fn()}}});vi.resetModules();
 const {handleContentMessage}=await import('../src/content/index');
 const response:any=await new Promise(resolve=>handleContentMessage({action:'POLL_FLOW_RESULT',payload:{handle}},{},resolve));
 expect(response.errorCode).toBe('FLOW_SNAPSHOT_LOST');
});

