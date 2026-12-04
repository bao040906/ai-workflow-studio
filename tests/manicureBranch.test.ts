import {it,expect,vi} from 'vitest';
import {WorkflowEngine} from '../src/workflows/engine';
import {providerRegistry} from '../src/providers/registry';
import {manicureBranch} from '../src/workflows/manicureBranch';
it('passes dependent image outputs into the correct first and last video frame',async()=>{
 const submit=vi.spyOn(providerRegistry.get('flow'),'submit').mockImplementation(async request=>({success:true,state:'completed',outputs:[{id:'x',url:request.mediaType==='Video'?'video.mp4':request.prompt.includes('BEFORE')?'before.png':'design.png',mimeType:'image/png'}]}));
 try {
 const wf=manicureBranch();wf.nodes[0].data.config.mediaUrl='reference.png';
 const results=await WorkflowEngine.execute(wf);
 expect(results.get('out')).toBeDefined();
 expect(submit.mock.calls[1][0].refMedia?.[0].url).toBe('design.png');
 expect(submit.mock.calls[2][0].frames).toEqual({firstFrame:'before.png',lastFrame:'design.png'});
 }finally{submit.mockRestore();}
});
it('preserves both ordered references and Muse settings without claiming frame semantics',async()=>{
 const wf=manicureBranch('muse');expect(wf.edges.filter(e=>e.target==='video'&&e.targetHandle==='ref_media')).toHaveLength(2);
 const submit=vi.spyOn(providerRegistry.get('muse'),'submit').mockResolvedValue({success:false,state:'needs_user_action',error:'MUSE_DRIVER_UNAVAILABLE'});
 try{await expect(WorkflowEngine.executeNode(wf.nodes.find(n=>n.id==='video')!.data,{prompt:'p',ref_media:['before.png','after.png']},{slugMap:new Map(),results:new Map()} as any)).rejects.toThrow('MUSE_DRIVER_UNAVAILABLE');expect(submit.mock.calls[0][0].refMedia).toHaveLength(2);expect(submit.mock.calls[0][0].duration).toBe('20s');}finally{submit.mockRestore();}
});
