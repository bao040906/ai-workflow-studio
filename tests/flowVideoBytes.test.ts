// @vitest-environment happy-dom
import {afterEach,it,expect,vi} from 'vitest';
import {readFlowVideoBytes} from '../src/providers/flow/readVideoBytes';
import {readFlowVideoPreviewInPage} from '../src/providers/flow/videoPreview';
afterEach(()=>{vi.unstubAllGlobals();document.body.innerHTML='';});
it('uses a credentialed range request and returns video bytes without downloads',async()=>{
 const fetcher=vi.fn().mockResolvedValue(new Response('video',{headers:{'content-type':'video/mp4'}}));vi.stubGlobal('fetch',fetcher);
 expect(await readFlowVideoBytes('https://flow.google.com/asb/clip?authuser=1')).toEqual({mimeType:'video/mp4',dataUrl:'data:video/mp4;base64,dmlkZW8='});
 expect(fetcher).toHaveBeenCalledWith('https://flow.google.com/asb/clip?authuser=1',{credentials:'include',headers:{Range:'bytes=0-'}});
});
it('assembles all partial responses and verifies byte ranges',async()=>{
 const fetcher=vi.fn().mockResolvedValueOnce(new Response('abc',{status:206,headers:{'content-type':'video/mp4','content-range':'bytes 0-2/6'}})).mockResolvedValueOnce(new Response('def',{status:206,headers:{'content-type':'video/mp4','content-range':'bytes 3-5/6'}}));vi.stubGlobal('fetch',fetcher);
 expect((await readFlowVideoBytes('https://flow.google.com/asb/clip')).dataUrl).toBe('data:video/mp4;base64,YWJjZGVm');
 expect(fetcher.mock.calls[1][1].headers.Range).toBe('bytes=3-');
});
it('rejects HTML, unrelated URLs and incomplete ranges',async()=>{
 const fetcher=vi.fn().mockResolvedValue(new Response('login',{headers:{'content-type':'text/html'}}));vi.stubGlobal('fetch',fetcher);
 await expect(readFlowVideoBytes('https://example.com/video')).rejects.toThrow('INVALID_URL');
 expect(fetcher).not.toHaveBeenCalled();
 await expect(readFlowVideoBytes('https://flow.google.com/asb/clip')).rejects.toThrow('INVALID_BYTES');
 fetcher.mockResolvedValue(new Response('abc',{status:206,headers:{'content-range':'bytes 2-4/6'}}));
 await expect(readFlowVideoBytes('https://flow.google.com/asb/clip')).rejects.toThrow('INVALID_RANGE');
});
it('returns the exact tracked asset to the worker when page fetch is forbidden',async()=>{
 window.location.href='https://flow.google.com/u/1/project/p';
 document.body.innerHTML='<flow-grid-tile-container data-aiws-export="snap_test"><video src="https://flow.google.com/asb/clip?authuser=1"></video></flow-grid-tile-container>';
 const fetcher=vi.fn().mockImplementation(async()=>new Response('forbidden',{status:403}));vi.stubGlobal('fetch',fetcher);
 expect(await readFlowVideoPreviewInPage('snap_test')).toEqual({sourceUrl:'https://flow.google.com/asb/clip?authuser=1',readError:'FLOW_VIDEO_PAGE_HTTP_403'});
 expect(fetcher).toHaveBeenCalledTimes(2);
});
