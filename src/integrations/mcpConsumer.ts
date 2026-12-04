import { queueEngine } from '../queue/queueEngine';
import { WorkflowEngine } from '../workflows/engine';
import { db } from '../storage/db';

export interface MCPTaskRecord {
  id: string; owner?: string; prompt?: string; workflowId?: string;
  mediaType?: 'Image' | 'Video'; provider?: string; ratio?: string; quantity?: number;
  state: string; outputs?: any[]; error?: string; [key: string]: any;
}
export interface IdempotencyEntry {
  mcpTaskId: string; extensionJobId: string; type: 'generation' | 'workflow';
  claimedAt: number; state: string; reportedToBridge: boolean;
  task: MCPTaskRecord; pendingReport?: Partial<MCPTaskRecord>;
}
type Dependencies = { queue: typeof queueEngine; database: typeof db; execute: typeof WorkflowEngine.execute; fetch: typeof fetch };

/** Persistent outbox. Worker alarms call syncPendingTasks; no timers own completion. */
export class MCPConsumer {
  private static instance: MCPConsumer;
  private bridgeUrl = 'http://127.0.0.1:8765';
  private mappings = new Map<string, IdempotencyEntry>();
  private recovery?: Promise<void>;
  private serial: Promise<unknown> = Promise.resolve();
  private syncing = false;
  constructor(private deps: Dependencies = { queue: queueEngine, database: db, execute: WorkflowEngine.execute.bind(WorkflowEngine), fetch: (...args) => fetch(...args) }) {}
  static getInstance() { return this.instance ||= new MCPConsumer(); }
  setBridgeUrl(url: string) { this.bridgeUrl = url; }
  getIdempotencyMapping(id: string) { return this.mappings.get(id); }
  private async save(entry: IdempotencyEntry) {
    await this.deps.database.journal.put({id:`mcp_map_${entry.mcpTaskId}`, timestamp:Date.now(), action:'MCP_CLAIM', entityId:entry.mcpTaskId, data:entry});
    this.mappings.set(entry.mcpTaskId, entry);
  }
  async initRecovery(): Promise<void> {
    if (!this.recovery) this.recovery = this.recover().catch(error => { this.recovery = undefined; throw error; });
    return this.recovery;
  }
  private async recover() {
    await this.deps.queue.waitForReady();
    for (const row of await this.deps.database.journal.where('action').equals('MCP_CLAIM').toArray()) {
      this.mappings.set(row.data.mcpTaskId, row.data);
    }
    for (const entry of this.mappings.values()) {
      if (entry.reportedToBridge) continue;
      if (entry.type === 'workflow' && !entry.pendingReport) {
        // Replaying an interrupted workflow can repeat provider submissions.
        entry.pendingReport = {state:'needs_reconciliation',error:'WORKFLOW_INTERRUPTED: inspect previous node executions before resubmitting.'};
        await this.save(entry);
      } else if (entry.type === 'generation' && entry.task) {
        await this.ensureGeneration(entry);
      }
      await this.report(entry);
    }
  }
  async consumeTask(task: MCPTaskRecord): Promise<{success:boolean; extensionJobId?:string; error?:string}> {
    const operation = this.serial.then(async () => {
      await this.initRecovery();
      let entry = this.mappings.get(task.id);
      if (entry) { await this.report(entry); return {success:entry.state !== 'failed', extensionJobId:entry.extensionJobId}; }
      if (!task.id) throw new Error('MCP_TASK_ID_REQUIRED');
      entry = {mcpTaskId:task.id, extensionJobId:`mcp_${encodeURIComponent(task.id)}`, type:task.workflowId || task.owner === 'mcp_workflow' ? 'workflow':'generation', claimedAt:Date.now(), state:'claiming', reportedToBridge:false, task};
      await this.save(entry);
      if (entry.type === 'generation') await this.ensureGeneration(entry);
      else await this.executeWorkflow(entry);
      await this.report(entry);
      return {success:entry.state !== 'failed', extensionJobId:entry.extensionJobId, error:entry.pendingReport?.error};
    });
    this.serial = operation.catch(() => {});
    return operation;
  }
  private async ensureGeneration(entry: IdempotencyEntry) {
    // This ID is persisted before submit and is also the actual queue primary key.
    const t = entry.task;
    await this.deps.queue.submitJob({id:entry.extensionJobId, owner:'mcp', label:`MCP: ${(t.prompt || '').slice(0,30)}`, prompts:[t.prompt || ''], provider:t.provider || 'demo', mediaType:t.mediaType || 'Image', ratio:t.ratio, quantity:t.quantity});
    entry.state = 'running';
    await this.save(entry);
  }
  private async executeWorkflow(entry: IdempotencyEntry) {
    const wf = await this.deps.database.workflows.get(entry.task.workflowId || '');
    if (!wf) {
      entry.state = 'failed';
      entry.pendingReport = {state:'failed',error:'WORKFLOW_NOT_FOUND'};
      await this.save(entry); return;
    }
    entry.state = 'running'; await this.save(entry);
    try {
      const statuses = new Map<string,string>(); const errors: string[] = [];
      const results = await this.deps.execute(wf, (id,status,_p,_r,error) => {statuses.set(id,status); if(error) errors.push(`${id}: ${error}`);});
      const failed = wf.nodes.some(n => !['completed','skipped'].includes(statuses.get(n.id) || ''));
      entry.state = failed ? 'failed':'completed';
      entry.pendingReport = {state:entry.state, outputs:Array.from(results,([nodeId,result])=>({nodeId,result})), error:failed ? errors.join('; ') || 'WORKFLOW_INCOMPLETE':undefined};
    } catch(error: any) { entry.state = 'failed'; entry.pendingReport = {state:'failed',error:error.message}; }
    await this.save(entry);
  }
  private async report(entry: IdempotencyEntry) {
    if (entry.reportedToBridge) return;
    if (!entry.pendingReport && entry.type === 'generation') {
      const job = this.deps.queue.getJob(entry.extensionJobId);
      if (job && ['completed','partial','failed','cancelled','needs_reconciliation','needs_user_action'].includes(job.state)) {
        entry.state = job.state;
        entry.pendingReport = {state:job.state, outputs:job.items.flatMap(i=>i.outputs || []),error:job.items.map(i=>i.error).filter(Boolean).join('; ')};
        await this.save(entry);
      }
    }
    if (!entry.pendingReport) return;
    if (await this.updateBridgeTask(entry.mcpTaskId,entry.pendingReport)) {
      entry.reportedToBridge = ['completed','failed','partial','cancelled'].includes(entry.pendingReport.state || '');
      if (!entry.reportedToBridge && entry.type === 'generation') entry.pendingReport = undefined;
      await this.save(entry);
    }
  }
  async syncPendingTasks() {
    if(this.syncing) return; this.syncing = true;
    try {
      await this.initRecovery();
      for(const entry of this.mappings.values()) await this.report(entry);
      const res = await this.deps.fetch(`${this.bridgeUrl}/tasks`);
      if(!res.ok) throw new Error(`MCP_BRIDGE_HTTP_${res.status}`);
      for(const task of (await res.json()).jobs || []) {
        if(task.state === 'queued') await this.consumeTask(task);
      }
    } finally {this.syncing = false;}
  }
  async updateBridgeTask(id: string, update: Partial<MCPTaskRecord>) {
    try {
      const res = await this.deps.fetch(`${this.bridgeUrl}/tasks/${encodeURIComponent(id)}/update`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(update)});
      if(!res.ok) return false;
      const body = await res.json();
      return body.success === true;
    } catch {return false;}
  }
}
export const mcpConsumer = MCPConsumer.getInstance();
