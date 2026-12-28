import Dexie from 'dexie';
import {it,expect} from 'vitest';
import {PipelineRunStore} from '../src/pipeline/pipelineRunStore';
async function fixture(fn:(store:PipelineRunStore)=>Promise<void>){
 const db=new Dexie('file-lock-'+crypto.randomUUID()) as any;
 db.version(1).stores({pipeline_runs:'id,&jobId,&idempotencyKey,&activeProductKey,updatedAt'});
 const store=new PipelineRunStore(db);
 try{await fn(store);}finally{await db.delete();}
}
const input={source:'dragonnail.com',sku:'0326D239',batchId:'old',jobId:'pjob_file_old_12345',promptVersion:'file-agent-v1',provider:'flow' as const};
it('allows the same product in a new batch after closing its old file run and retains history',()=>fixture(async store=>{
 const old=await store.createOrGet(input);
 await expect(store.createOrGet({...input,batchId:'new',jobId:'pjob_file_new_12345'})).rejects.toThrow('active run');
 await store.closeFileAgentRun(input.jobId);
 const next=await store.createOrGet({...input,batchId:'new',jobId:'pjob_file_new_12345'});
 expect(next.created).toBe(true);expect((await store.getById(old.run.id))?.fileAgentClosedAt).toBeTruthy();
 expect((await store.list()).length).toBe(2);
}));
it('late Canvas synchronization cannot reacquire a closed file run lock',()=>fixture(async store=>{
 const old=await store.createOrGet(input);await store.closeFileAgentRun(input.jobId);
 await store.transition(old.run.id,'QUEUED');
 await store.markReconciliationRequired(old.run.id,{code:'UNKNOWN',stage:'QUEUED',message:'late sync',retryable:false});
 expect((await store.getById(old.run.id))?.activeProductKey).toBeUndefined();
 expect((await store.createOrGet({...input,batchId:'next',jobId:'pjob_file_next_12345'})).created).toBe(true);
}));
it('refuses to release another pipeline agent lock',()=>fixture(async store=>{
 const normal={...input,jobId:'pjob_sheet_12345',promptVersion:'sheet-v1'};const run=await store.createOrGet(normal);
 await expect(store.closeFileAgentRun(normal.jobId)).rejects.toThrow('SCOPE_MISMATCH');
 expect((await store.getById(run.run.id))?.activeProductKey).toBeTruthy();
}));
