import {it,expect,vi} from 'vitest';
import {observeFlowExport} from '../src/providers/flow/exportVideo';
it('waits for a matching completed real download and ignores unrelated downloads',async()=>{
 let create:any,change:any;let state='in_progress';const remove=vi.fn();vi.stubGlobal('chrome',{downloads:{onCreated:{addListener:(f:any)=>create=f,removeListener:remove},onChanged:{addListener:(f:any)=>change=f,removeListener:remove},search:vi.fn(async()=>[{id:2,filename:'Nail_video_123.mp4',url:'blob:https://flow.google.com/id',state,bytesReceived:state==='complete'?42:0}])}});
 try{let resolved=false;const task=observeFlowExport(1,'Nail video',async()=>{create({id:1,filename:'unrelated.mp4',url:'https://example.com/a'});create({id:2,filename:'Nail_video_123.mp4',url:'blob:https://flow.google.com/id'});},1000).then(r=>{resolved=true;return r;});await new Promise(r=>setTimeout(r,0));expect(resolved).toBe(false);state='complete';change({id:2});const receipt=await task;expect(receipt.bytes).toBe(42);expect(receipt.downloadId).toBe(2);expect(remove).toHaveBeenCalledTimes(2);}finally{vi.unstubAllGlobals();}
});
it('fails on export timeout without reporting fake completion or reactivating UI',async()=>{
 const activate=vi.fn(async()=>{}),remove=vi.fn();vi.stubGlobal('chrome',{downloads:{onCreated:{addListener:vi.fn(),removeListener:remove},onChanged:{addListener:vi.fn(),removeListener:remove}}});
 try{await expect(observeFlowExport(1,'Nail video',activate,10)).rejects.toThrow('FLOW_EXPORT_TIMEOUT');expect(activate).toHaveBeenCalledTimes(1);expect(remove).toHaveBeenCalledTimes(2);}finally{vi.unstubAllGlobals();}
});
