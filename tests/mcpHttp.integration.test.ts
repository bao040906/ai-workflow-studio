import {it,expect} from 'vitest';
import {spawn} from 'node:child_process';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {db} from '../src/storage/db';
import {QueueEngine} from '../src/queue/queueEngine';
import {MCPConsumer} from '../src/integrations/mcpConsumer';
import {WorkflowEngine} from '../src/workflows/engine';
it('real HTTP bridge -> consumer -> IndexedDB queue -> Demo media -> acknowledged bridge result',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'ai-studio-http-'));
 const child=spawn(process.execPath,['mcp-server/bridge.mjs'],{env:{...process.env,NODE_ENV:'integration',MCP_PORT:'18765',MCP_JOBS_FILE:join(dir,'jobs.json')},stdio:'ignore'});
 const base='http://127.0.0.1:18765';
 try{
  let ready=false;for(let i=0;i<50;i++){try{await fetch(base+'/tasks');ready=true;break;}catch{await new Promise(r=>setTimeout(r,50));}}
  expect(ready).toBe(true);
  const rpc=await fetch(base+'/rpc',{method:'POST',body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'submit_generation',arguments:{provider:'demo',prompt:'HTTP integration'}}})});
  const reply=JSON.parse((await rpc.json()).result.content[0].text);expect(reply.state).toBe('queued');
  const q=new QueueEngine();const c=new MCPConsumer({queue:q,database:db,execute:WorkflowEngine.execute.bind(WorkflowEngine),fetch});c.setBridgeUrl(base);
  await c.syncPendingTasks();await new Promise(r=>setTimeout(r,100));await c.syncPendingTasks();
  const jobs=(await (await fetch(base+'/tasks')).json()).jobs;
  expect(jobs[0].state).toBe('completed');
  expect(jobs[0].outputs[0].url).toMatch(/^data:image\/svg\+xml/);
  expect(decodeURIComponent(jobs[0].outputs[0].url)).toContain('HTTP integration');
  expect(c.getIdempotencyMapping(reply.jobId)?.reportedToBridge).toBe(true);
  await c.syncPendingTasks();expect(q.getJobs()).toHaveLength(1);
 }finally{child.kill();}
});
