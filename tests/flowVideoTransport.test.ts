// @vitest-environment happy-dom
import {it,expect,vi,afterEach} from 'vitest';
import {readFlowExportVideoInPage} from '../src/providers/flow/exportVideo';
afterEach(()=>vi.unstubAllGlobals());
it('converts a Flow-local video into transferable bytes for Canvas',async()=>{
 window.location.href='https://flow.google.com/project/p';
 vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,blob:async()=>new Blob([new Uint8Array([1,2,3])],{type:'video/mp4'})}));
 expect(await readFlowExportVideoInPage('blob:https://flow.google.com/local')).toEqual({dataUrl:'data:video/mp4;base64,AQID',bytes:3,mimeType:'video/mp4'});
});
it('refuses unrelated URLs before reading them',async()=>{
 window.location.href='https://flow.google.com/project/p';const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
 await expect(readFlowExportVideoInPage('https://example.com/video.mp4')).rejects.toThrow('FLOW_EXPORT_INVALID_URL');expect(fetcher).not.toHaveBeenCalled();
});
