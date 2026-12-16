import {it,expect,vi} from 'vitest';
import {manicureBranch} from '../src/workflows/manicureBranch';
import {duplicateNodes,layoutNodes,validateWorkflow} from '../src/workflows/canvasModel';
import {WorkflowEngine} from '../src/workflows/engine';
it('duplicates a downstream branch with remapped internal edges and cleared execution state',()=>{
 const wf=manicureBranch();const copy=duplicateNodes(wf,['design'],true);const added=copy.nodes.slice(wf.nodes.length);
 expect(added.map(n=>n.data.type)).toEqual(['flow_generate','flow_generate','flow_generate','output']);
 const ids=new Set(added.map(n=>n.id));expect(copy.edges.slice(wf.edges.length).every(e=>(ids.has(e.source)||wf.nodes.some(n=>n.id===e.source))&&ids.has(e.target))).toBe(true);
 expect(added.every(n=>n.data.status==='idle'&&n.data.result===undefined)).toBe(true);
});
it('lays out parents before children and rejects malformed import',()=>{
 const wf=layoutNodes(manicureBranch());expect(wf.nodes.find(n=>n.id==='before')!.position.x).toBeGreaterThan(wf.nodes.find(n=>n.id==='design')!.position.x);
 expect(()=>validateWorkflow({...wf,nodes:[...wf.nodes,wf.nodes[0]]})).toThrow('Invalid');
});
it('reports which Canvas node violates the workflow schema',()=>{
 const wf=manicureBranch();
 const unsupported=structuredClone(wf);unsupported.nodes[0].data.type='legacy_flow' as any;
 expect(()=>validateWorkflow(unsupported)).toThrow('unsupported node type "legacy_flow"');
 const badPosition=structuredClone(wf);badPosition.nodes[0].position.x=Number.NaN;
 expect(()=>validateWorkflow(badPosition)).toThrow('position must contain finite x and y');
 const duplicate=structuredClone(wf);duplicate.nodes[1].id=duplicate.nodes[0].id;
 expect(()=>validateWorkflow(duplicate)).toThrow('duplicate node id');
});
it('parallel scheduler waits for upstream dependencies and serializes Flow composers',async()=>{
 let active=0,max=0;const spy=vi.spyOn(WorkflowEngine,'executeNode').mockImplementation(async(data,inputs)=>{if(data.type==='flow_generate'){active++;max=Math.max(max,active);await new Promise(r=>setTimeout(r,5));active--;return inputs.prompt;}return data.config.text||inputs.input;});
 try{const wf=manicureBranch();await WorkflowEngine.execute(wf,undefined,{parallel:true});expect(max).toBe(1);}finally{spy.mockRestore();}
});
it('stop-on-error prevents later nodes and provider calls are never automatically retried',async()=>{
 const wf=manicureBranch();const spy=vi.spyOn(WorkflowEngine,'executeNode').mockImplementation(async data=>{if(data.type==='flow_generate')throw Error('uncertain submit');return data.config.text||'image';});
 try{await WorkflowEngine.execute(wf,undefined,{stopOnError:true,retryCount:3});expect(spy.mock.calls.filter(([data])=>data.type==='flow_generate')).toHaveLength(1);}finally{spy.mockRestore();}
});
it('multi-prompt splits only at explicit separator and retains order',async()=>{
 const result=await WorkflowEngine.executeNode({type:'text',label:'prompts',config:{text:'first\n---\nsecond',multiPrompt:true}},{},{slugMap:new Map(),results:new Map()} as any);
 expect(result).toEqual(['first','second']);
});
it('Mention reference filtering does not depend on whether prompt edge comes before media edge',async()=>{
 const wf=manicureBranch();wf.nodes.find(n=>n.id==='reference')!.data.slug='reference';wf.nodes.find(n=>n.id==='design')!.data.config.refMode='Mention';wf.nodes.find(n=>n.id==='designPrompt')!.data.config.text='use @reference';
 let captured:any;const spy=vi.spyOn(WorkflowEngine,'executeNode').mockImplementation(async(data,inputs)=>{if(data.label==='Finished nail image'){captured=inputs.ref_media;return 'design';}return data.type==='reference_media'?'image':data.config.text||'result';});
 try{await WorkflowEngine.execute(wf);expect(captured).toBe('image');}finally{spy.mockRestore();}
});
