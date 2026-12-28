import {afterEach,it,expect,vi} from 'vitest';
import {agentAction} from '../src/integrations/fileAgent/worker';
const key='aiws_file_agent_batch';
afterEach(()=>vi.unstubAllGlobals());
function fixture(status='stopped',phase='running'){
 const batch={id:'batch-old',status,items:[{phase,product:{jobId:'job-old'}}]};
 const data:Record<string,any>={[key]:batch,aiws_file_agent_draft:{products:[{title:'Keep draft'}]}};
 const clear=vi.fn();
 vi.stubGlobal('chrome',{storage:{local:{get:async(k:string)=>({[k]:data[k]}),set:async(v:any)=>Object.assign(data,v),remove:async(k:string)=>{delete data[k];}}},alarms:{clear}});
 return {batch,data,clear};
}
it('archives stopped queue and releases it for the same TXT without submitting anything',async()=>{
 const {data,batch,clear}=fixture();
 await agentAction('A1_AGENT_RESET',{batchId:batch.id,confirmNoActiveProviderJob:true});
 expect(data[key]).toBeUndefined();expect(data['aiws_file_agent_history_'+batch.id]).toMatchObject(batch);
 expect(data.aiws_file_agent_draft.products).toHaveLength(1);expect(clear).toHaveBeenCalledWith('FILE_AGENT_WATCH');
 expect((await agentAction('A1_AGENT_STATE')).batch).toBeUndefined();
});
it('keeps an ambiguous provider job until explicitly confirmed',async()=>{
 const {data}=fixture();await expect(agentAction('A1_AGENT_RESET',{batchId:'batch-old'})).rejects.toThrow('xác nhận');expect(data[key]).toBeDefined();
});
it('rejects stale UI and running queues',async()=>{
 fixture();await expect(agentAction('A1_AGENT_RESET',{batchId:'other',confirmNoActiveProviderJob:true})).rejects.toThrow('thay đổi');
 fixture('running');await expect(agentAction('A1_AGENT_RESET',{batchId:'batch-old',confirmNoActiveProviderJob:true})).rejects.toThrow('Dừng Agent');
});
it('allows a pre-submission error to be cleared without provider confirmation',async()=>{
 const {data}=fixture('error','preparing');await agentAction('A1_AGENT_RESET',{batchId:'batch-old'});expect(data[key]).toBeUndefined();
});
it('dequeues stopped products but keeps other queued links',async()=>{
 const {data,batch}=fixture('running','preparing');
 Object.assign(batch,{queueId:'q1'});Object.assign(batch.items[0].product,{productUrl:'https://shop.test/a'});
 data.aiws_file_agent_draft={queueId:'q1',products:[{productUrl:'https://shop.test/a'},{productUrl:'https://shop.test/b'}]};
 await agentAction('A1_AGENT_STOP');
 expect(data.aiws_file_agent_draft.products).toEqual([{productUrl:'https://shop.test/b'}]);expect(data[key].status).toBe('stopped');
});
it('treats identical links reimported from TXT as a new queue',async()=>{
 const {data,batch}=fixture('running','preparing');Object.assign(batch,{queueId:'q1'});
 Object.assign(batch.items[0].product,{productUrl:'https://shop.test/a'});
 const products=[{productUrl:'https://shop.test/a'}];
 const first=await agentAction('A1_AGENT_DRAFT',{products});
 const second=await agentAction('A1_AGENT_DRAFT',{products});
 expect(first.draft.queueId).not.toBe(second.draft.queueId);
 await agentAction('A1_AGENT_STOP');
 expect(data.aiws_file_agent_draft.products).toEqual(products);
});
