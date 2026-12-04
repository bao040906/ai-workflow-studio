import {it,expect} from 'vitest';
import {QueueEngine} from '../src/queue/queueEngine';
import {BaseAdapter} from '../src/providers/baseAdapter';
import {DemoAdapter} from '../src/providers/demoAdapter';
import {providerRegistry} from '../src/providers/registry';
it('async provider requesting manual export stops polling and surfaces the action without fake completion',async()=>{
 class ManualExport extends BaseAdapter {
 id='manual-export-test';name='test';description='test';models=[];
 getCapabilities(){return new DemoAdapter().getCapabilities();}
 async submit(){return {success:true,state:'running' as const};}
 async getJobStatus(){return {success:false,state:'needs_user_action' as const,errorCode:'MANUAL_EXPORT',userActionPrompt:'Download original in Flow'};}
 }
 providerRegistry.register(new ManualExport());const engine=new QueueEngine();
 const job=await engine.submitJob({owner:'test',label:'manual export',provider:'manual-export-test',prompts:['p']});
 await new Promise(resolve=>setTimeout(resolve,3300));
 expect(job.state).toBe('needs_user_action');expect(job.completedCount).toBe(0);expect(job.items[0].errorCode).toBe('MANUAL_EXPORT');expect(engine.getActiveSlots('manual-export-test')).toBe(0);
});
