import {afterEach,beforeEach,it,expect,vi} from 'vitest';
let data:Record<string,any>;
beforeEach(()=>{vi.resetModules();vi.useFakeTimers();vi.setSystemTime(100000);data={};vi.stubGlobal('chrome',{storage:{local:{get:async(key:string)=>({[key]:data[key]}),set:async(value:any)=>Object.assign(data,value)}}});});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});
it('allows the first request immediately and spaces later requests by 30 seconds',async()=>{
 const p=await import('../src/providers/flow/pacing');await p.waitFlowTurn();let ready=false;
 const next=p.waitFlowTurn().then(()=>{ready=true;});await vi.advanceTimersByTimeAsync(29999);expect(ready).toBe(false);await vi.advanceTimersByTimeAsync(1);await next;expect(ready).toBe(true);
});
it('waits 30 seconds after completion and does not extend the pause for repeated result polls',async()=>{
 const p=await import('../src/providers/flow/pacing');await p.waitFlowTurn();await vi.advanceTimersByTimeAsync(60000);await p.flowFinished('result1');
 let ready=false;const next=p.waitFlowTurn().then(()=>{ready=true;});await vi.advanceTimersByTimeAsync(10000);await p.flowFinished('result1');await vi.advanceTimersByTimeAsync(19999);expect(ready).toBe(false);await vi.advanceTimersByTimeAsync(1);await next;
});
it('lets completion extend a pending wait without allowing concurrent reservations',async()=>{
 const p=await import('../src/providers/flow/pacing');await p.waitFlowTurn();const times:number[]=[];
 const a=p.waitFlowTurn().then(()=>times.push(Date.now())),b=p.waitFlowTurn().then(()=>times.push(Date.now()));
 await vi.advanceTimersByTimeAsync(20000);await p.flowFinished('slow-result');await vi.advanceTimersByTimeAsync(29999);expect(times).toEqual([]);
 await vi.advanceTimersByTimeAsync(30001);await Promise.all([a,b]);expect(times).toEqual([150000,180000]);
});
it('preserves a 15-minute restriction across worker reload and requires a new explicit attempt',async()=>{
 let p=await import('../src/providers/flow/pacing');await p.flowLimited('HTTP 429 Too many requests');vi.resetModules();p=await import('../src/providers/flow/pacing');
 await expect(p.waitFlowTurn()).rejects.toThrow('FLOW_RATE_LIMITED');await vi.advanceTimersByTimeAsync(900000);await p.waitFlowTurn();
 expect(p.flowRestriction('Verify you are human')).toBe('FLOW_VERIFICATION_REQUIRED');
});
it('cancels before dispatch when the batch is stopped during the pause',async()=>{
 const p=await import('../src/providers/flow/pacing');await p.waitFlowTurn();let stopped=false;
 const pending=p.waitFlowTurn(async()=>stopped);const assertion=expect(pending).rejects.toThrow('FLOW_QUEUE_STOPPED');await vi.advanceTimersByTimeAsync(1000);stopped=true;await vi.advanceTimersByTimeAsync(1000);await assertion;
});
it('stops the workflow after a rate limit even when stopOnError is disabled',async()=>{
 const {WorkflowEngine}=await import('../src/workflows/engine');const {providerRegistry}=await import('../src/providers/registry');
 const submit=vi.spyOn(providerRegistry.get('flow'),'submit').mockResolvedValue({success:false,state:'needs_user_action',errorCode:'FLOW_RATE_LIMITED',error:'FLOW_RATE_LIMITED: Too many requests'});
 try{
 const nodes=['a','b'].map(id=>({id,type:'universal',position:{x:0,y:0},data:{type:'flow_generate',label:id,config:{prompt:'test',mediaType:'Image'}}}));
 await WorkflowEngine.execute({id:'rate-test',name:'test',version:1,description:'',nodes,edges:[]} as any,undefined,{stopOnError:false});
 expect(submit).toHaveBeenCalledTimes(1);
 }finally{submit.mockRestore();}
});
