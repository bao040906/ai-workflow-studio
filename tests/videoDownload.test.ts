import {it,expect,vi} from 'vitest';
import {downloadVerifiedVideo} from '../src/providers/flow/videoDownload';
it('does not report download completion just because Chrome accepted the download',async()=>{
 vi.stubGlobal('chrome',{downloads:{download:vi.fn().mockResolvedValue(42),search:vi.fn().mockResolvedValue([{state:'interrupted',error:'NETWORK_FAILED'}])}});
 try{await expect(downloadVerifiedVideo('https://flow.google.com/video.mp4','test.mp4')).rejects.toThrow('VIDEO_DOWNLOAD_INTERRUPTED');}finally{vi.unstubAllGlobals();}
});
it('returns a real Chrome download receipt and bytes only for completed nonempty file',async()=>{
 vi.stubGlobal('chrome',{downloads:{download:vi.fn().mockResolvedValue(42),search:vi.fn().mockResolvedValue([{state:'complete',bytesReceived:1024,filename:'actual.mp4'}])}});
 try{expect(await downloadVerifiedVideo('https://flow.google.com/video.mp4','test.mp4')).toEqual({downloadId:42,filename:'actual.mp4',bytes:1024});}finally{vi.unstubAllGlobals();}
});
