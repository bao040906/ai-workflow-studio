import {it,expect,vi,afterEach} from 'vitest';
import {activateNativeFlowGenerate,shouldRescueFlowSubmit} from '../src/providers/flow/nativeGenerate';
afterEach(()=>vi.unstubAllGlobals());
const url='https://flow.google.com/project/p';
it('rescues only the exact unchanged draft when Flow stayed idle and created no tile',()=>{
 expect(shouldRescueFlowSubmit({promptPresent:true,promptUnchanged:true,submitReady:true,generationVisible:false,newTileVisible:false,hasForm:true})).toBe(true);
 expect(shouldRescueFlowSubmit({promptPresent:true,promptUnchanged:true,submitReady:true,generationVisible:false,newTileVisible:false,hasForm:false})).toBe(true);
 for(const patch of [{promptPresent:false},{promptUnchanged:false},{submitReady:false},{generationVisible:true},{newTileVisible:true}])
  expect(shouldRescueFlowSubmit({promptPresent:true,promptUnchanged:true,submitReady:true,generationVisible:false,newTileVisible:false,hasForm:true,...patch} as any)).toBe(false);
});
it('requires explicit debugger permission before attaching or clicking',async()=>{
 const attach=vi.fn();vi.stubGlobal('chrome',{permissions:{contains:vi.fn(async()=>false)},debugger:{attach}});
 await expect(activateNativeFlowGenerate(1,url)).rejects.toThrow('PERMISSION_REQUIRED');expect(attach).not.toHaveBeenCalled();
});
it('rejects targets outside Flow projects',async()=>{await expect(activateNativeFlowGenerate(1,'https://example.com/project/p')).rejects.toThrow('INVALID_TARGET');});
it('enters the Generate control before one fixed input pair and detaches only its own session',async()=>{
 const attach=vi.fn(async()=>{}),detach=vi.fn(async()=>{}),send=vi.fn(async()=>{});
 vi.stubGlobal('chrome',{permissions:{contains:vi.fn(async()=>true)},tabs:{get:vi.fn(async()=>({url}))},scripting:{executeScript:vi.fn(async()=>[{result:{x:10,y:20,projectPath:'/project/p',promptText:'Nail prompt',promptUnchanged:true}}])},debugger:{attach,detach,sendCommand:send}});
 expect(await activateNativeFlowGenerate(1,url)).toEqual({attempted:true});expect(send.mock.calls.map((c:any)=>c[2].type)).toEqual(['mouseMoved','mousePressed','mouseReleased']);expect(detach).toHaveBeenCalledTimes(1);
});
it('moves into the 1080p menu item before pressing it',async()=>{
 const send=vi.fn(async()=>{}),detach=vi.fn(async()=>{});
 let reads=0;
 vi.stubGlobal('chrome',{permissions:{contains:vi.fn(async()=>true)},tabs:{get:vi.fn(async()=>({url}))},scripting:{executeScript:vi.fn(async()=>[{result:++reads===1?'closed':{x:reads===2?10:30,y:reads===2?20:40,projectPath:'/project/p'}}])},debugger:{attach:vi.fn(async()=>{}),detach,sendCommand:send}});
 expect(await activateNativeFlowGenerate(1,url,'snap_test')).toEqual({attempted:true});
 expect(send.mock.calls.map((c:any)=>c[2].type)).toEqual(['mouseMoved','mousePressed','mouseReleased']);
 expect(send.mock.calls.map((c:any)=>[c[2].x,c[2].y])).toEqual([[30,40],[30,40],[30,40]]);
 expect(reads).toBe(4); // Panel check, preflight, post-attach point, menu acknowledgement.
 expect(detach).toHaveBeenCalledTimes(1);
});
it('waits for a temporarily obscured 1080p menu item before clicking',async()=>{
 const send=vi.fn(async()=>{});let reads=0;
 vi.stubGlobal('chrome',{permissions:{contains:vi.fn(async()=>true)},tabs:{get:vi.fn(async()=>({url}))},scripting:{executeScript:vi.fn(async()=>[{result:++reads===1?'closed':reads===2?{error:'FLOW_1080P_CONTROL_OBSCURED',projectPath:'/project/p'}:reads===5?false:{x:10,y:20,projectPath:'/project/p'}}])},debugger:{attach:vi.fn(async()=>{}),detach:vi.fn(async()=>{}),sendCommand:send}});
 expect(await activateNativeFlowGenerate(1,url,'snap_test')).toEqual({attempted:true});
 expect(send.mock.calls.map((c:any)=>c[2].type)).toEqual(['mouseMoved','mousePressed','mouseReleased']);
 expect(reads).toBe(5);
});
it('accepts the Flow prompt wrapper as the hit target for its own Generate button',async()=>{
 const button={hidden:false,disabled:false,type:'submit',click:vi.fn(),classList:{contains:()=>true},getAttribute:()=>null,title:'',innerText:'',getClientRects:()=>[{}],getBoundingClientRect:()=>({left:10,top:10,width:20,height:20}),contains:(hit:any)=>hit===button,closest:()=>null};
 const editor={innerText:'Nail prompt'};
 const composer={querySelectorAll:()=>[button],querySelector:()=>editor,contains:(node:any)=>node===button||node===composer,innerText:'Nail prompt'};
 vi.stubGlobal('document',{documentElement:{getClientRects:()=>[{}]},querySelector:(selector:string)=>selector==='flow-base-prompt-box'?composer:null,querySelectorAll:()=>[],elementFromPoint:()=>composer,activeElement:null});
 vi.stubGlobal('HTMLElement',class {});
 vi.stubGlobal('HTMLTextAreaElement',class {});
 vi.stubGlobal('location',{pathname:'/project/p'});vi.stubGlobal('innerWidth',100);vi.stubGlobal('innerHeight',100);
 const send=vi.fn(async()=>{});let calls=0;
 vi.stubGlobal('chrome',{permissions:{contains:vi.fn(async()=>true)},tabs:{get:vi.fn(async()=>({url}))},scripting:{executeScript:vi.fn(async({func,args}:any)=>{
   calls++;if(calls===1)return [{result:'closed'}];
   return [{result:func(...(args||[]))}];
 })},debugger:{attach:vi.fn(async()=>{}),detach:vi.fn(async()=>{}),sendCommand:send}});
 await expect(activateNativeFlowGenerate(1,url)).resolves.toEqual({attempted:true});
 expect(send).toHaveBeenCalledTimes(3);
 expect(button.click).not.toHaveBeenCalled();
});
it('retries the 1080p click once when the menu did not close',async()=>{
 const send=vi.fn(async()=>{});let reads=0;
 vi.stubGlobal('chrome',{permissions:{contains:vi.fn(async()=>true)},tabs:{get:vi.fn(async()=>({url}))},scripting:{executeScript:vi.fn(async()=>{reads++;return [{result:reads===1?'closed':reads===4?true:reads===6?false:{x:10,y:20,projectPath:'/project/p'}}];})},debugger:{attach:vi.fn(async()=>{}),detach:vi.fn(async()=>{}),sendCommand:send}});
 expect(await activateNativeFlowGenerate(1,url,'snap_test')).toEqual({attempted:true});
 expect(send.mock.calls.map((c:any)=>c[2].type)).toEqual(['mouseMoved','mousePressed','mouseReleased','mouseMoved','mousePressed','mouseReleased']);
});
it('never detaches an existing debugger when attachment is refused',async()=>{
 const detach=vi.fn();vi.stubGlobal('chrome',{permissions:{contains:vi.fn(async()=>true)},tabs:{get:vi.fn(async()=>({url}))},scripting:{executeScript:vi.fn(async()=>[{result:{x:10,y:20,projectPath:'/project/p',promptText:'Nail prompt',promptUnchanged:true}}])},debugger:{attach:vi.fn(async()=>{throw Error('Another debugger attached')}),detach}});
 await expect(activateNativeFlowGenerate(1,url)).rejects.toThrow('Another debugger');expect(detach).not.toHaveBeenCalled();
});
it('uses the execution project after SPA navigation rather than the stale sender document URL',async()=>{
 const {nativeFlowProjectUrl}=await import('../src/providers/flow/nativeGenerate');
 expect(nativeFlowProjectUrl('https://flow.google.com/project/old','new')).toBe('https://flow.google.com/project/new');
 expect(()=>nativeFlowProjectUrl('https://example.com/project/old','new')).toThrow('INVALID_TARGET');
 expect(()=>nativeFlowProjectUrl('https://flow.google.com/project/old','../other')).toThrow('INVALID_TARGET');
});
it('still refuses a real tab project mismatch before any click',async()=>{
 const attach=vi.fn();vi.stubGlobal('chrome',{permissions:{contains:vi.fn(async()=>true)},tabs:{get:vi.fn(async()=>({url:'https://flow.google.com/project/other'}))},debugger:{attach}});
 await expect(activateNativeFlowGenerate(1,url)).rejects.toThrow('FLOW_PROJECT_CHANGED: before attach');expect(attach).not.toHaveBeenCalled();
});
it('refuses arbitrary native export selectors or tokens',async()=>{await expect(activateNativeFlowGenerate(1,url,'#somewhere')).rejects.toThrow('INVALID_EXPORT_TOKEN');});
it('reports the real Flow control error when an injected page has no ready button',async()=>{
 const attach=vi.fn();
 vi.stubGlobal('document',{documentElement:{getClientRects:()=>[]},querySelector:()=>null,querySelectorAll:()=>[]});
 vi.stubGlobal('location',{pathname:'/project/p'});
 vi.stubGlobal('chrome',{permissions:{contains:vi.fn(async()=>true)},tabs:{get:vi.fn(async()=>({url}))},scripting:{executeScript:vi.fn(async({func,args}:any)=>[{result:func(...(args||[]))}])},debugger:{attach}});
 await expect(activateNativeFlowGenerate(1,url)).rejects.toThrow('FLOW_GENERATE_NOT_READY');
 await expect(activateNativeFlowGenerate(1,url,'snap_test')).rejects.toThrow('FLOW_VIDEO_NOT_READY');
 expect(attach).not.toHaveBeenCalled();
});

it('never clicks Generate when final prompt readback is empty or mismatched',async()=>{
 for(const promptText of ['', 'wrong prompt']){
  const send=vi.fn(async()=>{});
  vi.stubGlobal('chrome',{permissions:{contains:vi.fn(async()=>true)},tabs:{get:vi.fn(async()=>({url}))},scripting:{executeScript:vi.fn(async()=>[{result:{x:10,y:20,projectPath:'/project/p',promptText,promptUnchanged:false}}])},debugger:{attach:vi.fn(async()=>{}),detach:vi.fn(async()=>{}),sendCommand:send}});
  await expect(activateNativeFlowGenerate(1,url,undefined,'wanted prompt')).rejects.toThrow('FLOW_PROMPT_NOT_VERIFIED');
  expect(send).not.toHaveBeenCalled();
 }
});
