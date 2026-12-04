import { describe,it,expect,beforeEach,afterEach,vi } from 'vitest';
import { db } from '../src/storage/db';
import { QueueEngine } from '../src/queue/queueEngine';
import { MCPConsumer } from '../src/integrations/mcpConsumer';
import { WorkflowEngine } from '../src/workflows/engine';
import { GoogleFlowDOMDriver } from '../src/content/index';

const task = {id:'restart-task',state:'queued',prompt:'test',provider:'demo'};
const ack = vi.fn(async () => new Response(JSON.stringify({success:true,updated:true})));
function consumer(queue: QueueEngine, transport: any = ack) {
 return new MCPConsumer({queue,database:db,execute:WorkflowEngine.execute.bind(WorkflowEngine),fetch:transport});
}
beforeEach(async()=>{await new Promise(r=>setTimeout(r,100)); for(const table of db.tables) await table.clear(); ack.mockClear();});
afterEach(()=>vi.unstubAllGlobals());
describe('Durable restart regression',()=>{
 it('restores the execution handle from committed IndexedDB with a NEW queue owner',async()=>{
  const q = new QueueEngine(); await q.waitForReady();
  const job = await q.submitJob({id:'handle-job',owner:'test',label:'h',prompts:['p'],provider:'demo'});
  await new Promise(r=>setTimeout(r,100));
  // Commit an interrupted item exactly as the worker persists it.
  const handle={tabId:1,projectId:'p',jobId:job.id,itemId:job.items[0].id,resultIdentifier:'snapshot'};
  await db.queue_items.update(job.items[0].id,{state:'running',executionHandle:handle});
  await db.jobs.update(job.id,{state:'running'});
  const restarted=new QueueEngine();await restarted.waitForReady();
  expect(restarted.getJob(job.id)?.items[0].executionHandle).toEqual(handle);
  expect(restarted.getJob(job.id)?.items[0].state).toBe('needs_reconciliation');
 });
 it('recovers a committed claim before job creation',async()=>{
  await db.journal.put({id:'mcp_map_restart-task',action:'MCP_CLAIM',entityId:task.id,timestamp:1,data:{mcpTaskId:task.id,extensionJobId:'mcp_restart-task',type:'generation',state:'claiming',claimedAt:1,reportedToBridge:false,task}});
  const q=new QueueEngine(); const c=consumer(q);await c.initRecovery();
  expect(q.getJob('mcp_restart-task')).toBeDefined();
  expect(await db.jobs.count()).toBe(1);
 });
 it('crash AFTER job commit, BEFORE mapping confirmation never creates another job',async()=>{
  const q=new QueueEngine();await q.waitForReady();
  const wrapped=Object.create(q); wrapped.submitJob=async (params:any)=>{await q.submitJob(params);throw Error('POWER_LOSS');};
  await expect(consumer(wrapped).consumeTask(task)).rejects.toThrow('POWER_LOSS');
  const restartedQueue=new QueueEngine();const restarted=consumer(restartedQueue);
  await restarted.initRecovery();await restarted.consumeTask(task);
  expect(await db.jobs.count()).toBe(1);
  expect(restarted.getIdempotencyMapping(task.id)?.extensionJobId).toBe('mcp_restart-task');
 });
 it('retains outbox on HTTP failure and retries with a NEW consumer after restart',async()=>{
  const q=new QueueEngine();const offline=consumer(q,async()=>{throw Error('OFFLINE');});
  await offline.consumeTask(task);
  await new Promise(r=>setTimeout(r,100));
  await offline.syncPendingTasks().catch(()=>{});
  const row=await db.journal.get('mcp_map_restart-task');
  expect(row?.data.reportedToBridge).toBe(false);
  expect(row?.data.pendingReport?.state).toBe('completed');
  const restarted=consumer(new QueueEngine());await restarted.initRecovery();
  expect((await db.journal.get('mcp_map_restart-task'))?.data.reportedToBridge).toBe(true);
  expect(ack).toHaveBeenCalled();
 });
 it('server success=false must NOT acknowledge persisted results',async()=>{
  const c=consumer(new QueueEngine(),async()=>new Response(JSON.stringify({success:false})));
  await c.consumeTask({...task,workflowId:'absent'});
  expect((await db.journal.get('mcp_map_restart-task'))?.data.reportedToBridge).toBe(false);
 });
 it('repeated cold initialization calls share one readiness promise',async()=>{
  const q=new QueueEngine();await Promise.all([q.waitForReady(),q.waitForReady(),q.waitForReady()]);
  const scan=vi.spyOn(q,'bootReconciliation'); await q.waitForReady();expect(scan).not.toHaveBeenCalled();
 });
 it('default model names cannot bypass DOM readback verification',()=>{
  vi.stubGlobal('document',{querySelectorAll:()=>[]});
  expect(GoogleFlowDOMDriver.verifyModelApplied('veo-2')).toBe(false);
  expect(GoogleFlowDOMDriver.verifyModelApplied('imagen-3')).toBe(false);
 });
});
