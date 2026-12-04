import {it,expect,vi} from 'vitest';
import {WorkflowEngine} from '../src/workflows/engine';
const context:any={results:new Map(),slugMap:new Map()};
it('Download executor propagates a real interrupted download instead of returning a fake receipt',async()=>{
 vi.stubGlobal('chrome',{downloads:{download:vi.fn().mockResolvedValue(99),search:vi.fn().mockResolvedValue([{state:'interrupted',error:'NETWORK_FAILED'}])}});
 try{await expect(WorkflowEngine.executeNode({type:'download',label:'download',config:{}},{input:'https://example.com/video.mp4'},context)).rejects.toThrow('VIDEO_DOWNLOAD_INTERRUPTED');}finally{vi.unstubAllGlobals();}
});
it('Download executor preserves MP4 extension and returns a Chrome-completed receipt',async()=>{
 const download=vi.fn().mockResolvedValue(99);vi.stubGlobal('chrome',{downloads:{download,search:vi.fn().mockResolvedValue([{state:'complete',bytesReceived:55,filename:'actual.mp4'}])}});
 try{const r=await WorkflowEngine.executeNode({type:'download',label:'download',config:{}},{input:{outputUrl:'https://example.com/video.mp4'}},context);expect(r.downloaded).toBe(true);expect(r.downloadId).toBe(99);expect(download.mock.calls[0][0].filename).toMatch(/\.mp4$/);}finally{vi.unstubAllGlobals();}
});
