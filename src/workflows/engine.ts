import {readFlowPreview} from './flowPreview';
import { WorkflowDefinition, WorkflowNodeData, arePortsCompatible } from './types';
import { providerRegistry } from '../providers/registry';
import { db } from '../storage/db';
import { getSettings } from '../storage/chromeStorage';
import {downloadVerifiedVideo} from '../providers/flow/videoDownload';
import {storedBlobToDataUrl} from './bulkInputImages';

function hasValidFlowHandle(handle: any): boolean {
  return !!handle && Number.isInteger(handle.tabId) && handle.tabId > 0 &&
    typeof handle.resultIdentifier === 'string' && handle.resultIdentifier.length > 0;
}

async function recoverFlowExecutionHandle(adapter: any, request: any): Promise<any | undefined> {
  if (typeof adapter?.getStatus !== 'function') return undefined;
  try {
    const status = await adapter.getStatus({
      projectId: request.options?.projectId,
      tabId: request.options?.tabId,
    });
    const candidate = status?.executionHandle;
    if (
      hasValidFlowHandle(candidate) &&
      candidate.jobId === request.jobId &&
      candidate.itemId === request.itemId &&
      (request.options?.tabId === undefined || candidate.tabId === request.options.tabId) &&
      (!request.options?.projectId || candidate.projectId === request.options.projectId)
    ) return candidate;
  } catch {
    // Keep the original submit state; recovery must never trigger a second submit.
  }
  return undefined;
}

export interface ExecutionContext {
  workflowId: string;
  flowProjectId?: string;
  flowTabId?: number;
  results: Map<string, any>;
  nodeStatuses: Map<string, 'idle' | 'running' | 'completed' | 'failed' | 'skipped'>;
  errors: Map<string, string>;
  slugMap: Map<string, string>;
  onNodeUpdate?: (nodeId: string, status: string, progress?: number, result?: any, error?: string) => void;
}

export class WorkflowEngine {
  private static flowLane: Promise<void> = Promise.resolve();
  public static getExecutionOrder(wf: WorkflowDefinition): string[] {
    const inDegree: Map<string, number> = new Map();
    const adj: Map<string, string[]> = new Map();

    for (const node of wf.nodes) {
      inDegree.set(node.id, 0);
      adj.set(node.id, []);
    }

    for (const edge of wf.edges) {
      if (adj.has(edge.source) && inDegree.has(edge.target)) {
        adj.get(edge.source)!.push(edge.target);
        inDegree.set(edge.target, (inDegree.get(edge.target) || 0) + 1);
      }
    }

    const queue: string[] = [];
    for (const [nodeId, deg] of inDegree.entries()) {
      if (deg === 0) queue.push(nodeId);
    }

    const order: string[] = [];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      order.push(curr);

      for (const neighbor of adj.get(curr) || []) {
        inDegree.set(neighbor, inDegree.get(neighbor)! - 1);
        if (inDegree.get(neighbor) === 0) {
          queue.push(neighbor);
        }
      }
    }

    if (order.length !== wf.nodes.length) {
      throw new Error('Graph cycle detected! Workflows cannot contain recursive loops.');
    }

    return order;
  }

  public static async execute(
    wf: WorkflowDefinition,
    onNodeUpdate?: (nodeId: string, status: string, progress?: number, result?: any, error?: string) => void,
    options: {delaySeconds?:number;stopOnError?:boolean;shouldStop?:()=>boolean;parallel?:boolean;retryCount?:number;timeoutSeconds?:number;reuseCompletedUpstream?:boolean;onlyNodeId?:string;flowProjectId?:string;flowTabId?:number} = {}
  ): Promise<Map<string, any>> {
    const order = this.getExecutionOrder(wf);
    const ctx: ExecutionContext = {
      workflowId: wf.id,
      flowProjectId: options.flowProjectId || (wf as any).execution?.flowProjectId,
      flowTabId: options.flowTabId ?? (wf as any).execution?.flowTabId,
      results: new Map(),
      nodeStatuses: new Map(),
      errors: new Map(),
      slugMap: new Map(),
      onNodeUpdate,
    };

    for (const node of wf.nodes) {
      if (node.data.slug) {
        ctx.slugMap.set(node.data.slug, node.id);
      }
    }

    const skippedNodes = new Set<string>();

    let stopped=false;
    const runNode=async(nodeId:string)=>{
      if(stopped || options.shouldStop?.())return;
      const node = wf.nodes.find((n) => n.id === nodeId);
      if (!node) return;

      if (
        options.reuseCompletedUpstream &&
        nodeId !== options.onlyNodeId &&
        node.data.status === 'completed' &&
        node.data.result !== undefined
      ) {
        ctx.results.set(nodeId, node.data.result);
        ctx.nodeStatuses.set(nodeId, 'completed');
        onNodeUpdate?.(nodeId, 'completed', 100, node.data.result);
        return;
      }

      if (node.data.enabled === false || skippedNodes.has(nodeId)) {
        ctx.nodeStatuses.set(nodeId, 'skipped');
        onNodeUpdate?.(nodeId, 'skipped');

        for (const edge of wf.edges.filter((e) => e.source === nodeId)) {
          skippedNodes.add(edge.target);
        }
        return;
      }

      const incomingEdges = wf.edges.filter((e) => e.target === nodeId);
      const inputs: Record<string, any> = {};

      for (const edge of incomingEdges) {
        const sourceResult = ctx.results.get(edge.source);
        const handleName = edge.targetHandle || 'input';
        if(['ref_media','image_ref'].includes(handleName)&&node.data.config.refMode==='Mention'){
          const slug=wf.nodes.find(n=>n.id===edge.source)?.data.slug;
          const promptEdge=incomingEdges.find(e=>e.targetHandle==='prompt');
          const connectedPrompt=promptEdge?ctx.results.get(promptEdge.source):undefined;
          const prompt=String(node.data.config.useOwnPrompt?node.data.config.prompt:connectedPrompt||node.data.config.prompt||'');
          if(!slug||!prompt.includes('@'+slug))continue;
        }
        inputs[handleName] = (['ref_media','image_ref'].includes(handleName)||node.data.type==='merge_data') && inputs[handleName]!==undefined ? [...(Array.isArray(inputs[handleName])?inputs[handleName]:[inputs[handleName]]),sourceResult] : sourceResult;
      }

      try {
        ctx.nodeStatuses.set(nodeId, 'running');
        onNodeUpdate?.(nodeId, 'running', 10);

        const perform=async()=>{
          const safeRetry=['text','text_extract','transform','condition','merge_data','output','note_group'].includes(node.data.type);
          const attempts=safeRetry?1+Math.min(3,Math.max(0,options.retryCount||0)):1;
          for(let attempt=0;;attempt++){try{return await this.executeNode({...node.data,config:{...node.data.config,timeoutSeconds:options.timeoutSeconds,nodeId:node.id}},inputs,ctx);}catch(error){if(attempt+1>=attempts)throw error;}}
        };
        let result:any;
        if(node.data.type==='flow_generate'){
          const previous=this.flowLane;let release!:()=>void;this.flowLane=new Promise<void>(r=>release=r);
          await previous;try{if(stopped||options.shouldStop?.())return;result=await perform();}finally{release();}
        }else result=await perform();
        ctx.results.set(nodeId, result);
        ctx.nodeStatuses.set(nodeId, 'completed');
        onNodeUpdate?.(nodeId, 'completed', 100, result);

        if (node.data.type === 'condition' && result && typeof result.conditionMet === 'boolean') {
          const falseEdges = wf.edges.filter((e) => e.source === nodeId && e.sourceHandle === 'false');
          const trueEdges = wf.edges.filter((e) => e.source === nodeId && e.sourceHandle === 'true');

          const edgesToSkip = result.conditionMet ? falseEdges : trueEdges;
          for (const edge of edgesToSkip) {
            skippedNodes.add(edge.target);
          }
        }
      } catch (err: any) {
        ctx.nodeStatuses.set(nodeId, 'failed');
        ctx.errors.set(nodeId, err.message);
        onNodeUpdate?.(nodeId, 'failed', 100, undefined, err.message);

        for (const edge of wf.edges.filter((e) => e.source === nodeId)) {
          skippedNodes.add(edge.target);
        }
        if(options.stopOnError||/FLOW_RATE_LIMITED|FLOW_VERIFICATION_REQUIRED/.test(String(err.message)))stopped=true;
      }
      if(options.delaySeconds && node.data.type === 'flow_generate' && node.data.config?.mediaType === 'Video')await new Promise(resolve=>setTimeout(resolve,Math.min(60,Math.max(0,options.delaySeconds!))*1000));
    };
    if(options.parallel){
      const pending=new Map<string,Promise<void>>();
      for(const id of order){const parents=wf.edges.filter(e=>e.target===id).map(e=>pending.get(e.source)!);pending.set(id,Promise.all(parents).then(()=>runNode(id)));}
      await Promise.all(pending.values());
    }else for(const id of order)await runNode(id);
    return ctx.results;
  }

  public static async executeNode(
    data: WorkflowNodeData,
    inputs: Record<string, any>,
    ctx: ExecutionContext
  ): Promise<any> {
    const cfg = data.config || {};
    if(['flow_generate','chatgpt','grok','gemini'].includes(data.type)&&Array.isArray(inputs.prompt)){
      const results=[];for(const prompt of inputs.prompt)results.push(await this.executeNode(data,{...inputs,prompt},ctx));return results;
    }
    const rawReferences = inputs.ref_media ?? inputs.image_ref;
    const exactFlowImage=async(value:any)=>{
      const url=typeof value==='string'?value:value?.outputUrl||value?.url;
      if(value?.referenceDataUrl)return value.referenceDataUrl;
      if(typeof window!=='undefined'&&/^https?:$/.test(window.location.protocol)&&url?.startsWith('https://flow.google.com/asb/')&&value?.executionHandle){
        return await readFlowPreview(url,value.executionHandle);
      }
      return url;
    };
    const toWorkflowReference = async (value: any, index: number) => {
      if (typeof value === 'string') {
        return { id: 'workflow-ref-' + index, type: 'image' as const, url: value };
      }
      return {
        id: value?.id || ('workflow-ref-' + index),
        type: 'image' as const,
        url: await exactFlowImage(value),
        ...(value?.name ? { name: value.name } : {}),
        ...(value?.existingName ? { existingName: value.existingName } : {}),
        ...(value?.mimeType ? { mimeType: value.mimeType } : {}),
        ...(value?.base64 ? { base64: value.base64 } : {}),
      };
    };
    const references = rawReferences == null ? undefined : await Promise.all([rawReferences].flat(Infinity).map(toWorkflowReference));

    const resolvePrompt = (text: string = ''): string => {
      let resolved = text;
      for (const [slug, sourceNodeId] of ctx.slugMap.entries()) {
        const mention = `@${slug}`;
        if (resolved.includes(mention)) {
          const val = ctx.results.get(sourceNodeId);
          const replacement = typeof val === 'string' ? val : (val?.text || val?.output || JSON.stringify(val));
          resolved = resolved.split(mention).join(replacement || '');
        }
      }
      return resolved;
    };

    switch (data.type) {
      // 1. Google Flow Generate
      case 'flow_generate': {
        const prompt = resolvePrompt(cfg.useOwnPrompt ? cfg.prompt || '' : inputs.prompt || cfg.prompt || '');
        if (!prompt.trim()) throw new Error('Prompt is required for Flow Generate');
        const adapter = providerRegistry.get('flow');
        const uid = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID().slice(0, 8) : `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const nodeTag = cfg.nodeId || 'node';
        const submitPayload = {
          jobId: `flow_wf_${nodeTag}_${uid}`,
          itemId: `item_${nodeTag}_${uid}`,
          prompt,
          mediaType: cfg.mediaType || 'Image',
          model: cfg.model || (cfg.mediaType==='Video'?'current-video':'current-image'),
          refMedia: references,
          frames:
            inputs.first_frame || inputs.last_frame
              ? {
                  firstFrame:
                    typeof inputs.first_frame === 'string'
                      ? inputs.first_frame
                      : await exactFlowImage(inputs.first_frame) || inputs.first_frame,
                  lastFrame:
                    typeof inputs.last_frame === 'string'
                      ? inputs.last_frame
                      : await exactFlowImage(inputs.last_frame) || inputs.last_frame,
                }
              : undefined,
          ratio: cfg.ratio || '16:9',
          duration: cfg.duration || 'default',
          quantity: cfg.quantity || 1,
          options: {
            thinkingLevel: cfg.thinkingLevel,
            fileAgentBatchId: cfg.a1Product?.batchId,
            autoDownload: !!cfg.autoDownload,
            managedDownload: !!cfg.managedDownload,
            nodeId: cfg.nodeId,
            // A1 product branches are cloned from a Canvas template, which may
            // contain a project/tab target from a different Chromium profile.
            // Resolve these jobs against the active Flow tab in this browser.
            projectId: cfg.a1Product?.jobId ? undefined : cfg.projectId || ctx.flowProjectId,
            tabId: cfg.a1Product?.jobId ? undefined : typeof cfg.tabId === 'number' ? cfg.tabId : ctx.flowTabId,
          },
        };
        if (cfg.a1Product?.providerNode) {
          console.info('[A1 Flow model trace] engine', JSON.stringify({
            mediaType: submitPayload.mediaType,
            model: typeof submitPayload.model === 'string' ? submitPayload.model : null,
          }));
        }
        let res = await adapter.submit(submitPayload);

        const isTransientPollTimeout = (r: { state?: string; errorCode?: string }) =>
          r.state === 'needs_reconciliation' &&
          (['FLOW_POLL_TIMEOUT','FLOW_BRIDGE_TIMEOUT','FLOW_EXTENSION_CONTEXT_INVALIDATED','FLOW_EXTENSION_NOT_CONNECTED'].includes(r.errorCode||''));

        const deadline=Date.now()+Math.max(10,Math.min(900,cfg.timeoutSeconds||600))*1000;
        if (res.errorCode === 'FLOW_PROJECT_BUSY' && !hasValidFlowHandle(res.executionHandle)) {
          res = {
            ...res,
            success: false,
            state: 'needs_reconciliation',
            errorCode: 'FLOW_BUSY_HANDLE_MISSING',
            error: 'Flow has an active task but did not return its handle. No new generation was submitted; inspect the selected Flow project and reconcile that task.',
          };
        }
        if (res.errorCode === 'FLOW_PROJECT_BUSY' && res.executionHandle) {
          if (!hasValidFlowHandle(res.executionHandle)) {
            throw new Error('FLOW_BUSY_HANDLE_MISSING: Flow reported an active task without a valid result handle. Inspect the Flow tab before retrying.');
          }
          let busyRes = await adapter.getJobStatus(res.executionHandle);
          let busyTimeoutRetries = 0;
          while (
            (busyRes.state === 'running' || (isTransientPollTimeout(busyRes) && busyTimeoutRetries < 5)) &&
            Date.now() < deadline
          ) {
            if (isTransientPollTimeout(busyRes)) busyTimeoutRetries += 1;
            else busyTimeoutRetries = 0;
            await new Promise(resolve => setTimeout(resolve, 3000));
            const nextHandle = busyRes.executionHandle || res.executionHandle;
            if (!hasValidFlowHandle(nextHandle)) {
              throw new Error('FLOW_BUSY_HANDLE_MISSING: Flow lost the active task result handle while it was being reconciled. Inspect the Flow tab before retrying.');
            }
            busyRes = await adapter.getJobStatus(nextHandle);
          }
          if (busyRes.state === 'completed' || busyRes.state === 'failed') {
            res = await adapter.submit(submitPayload);
          } else {
            throw new Error(
              busyRes.error ||
                res.error ||
                busyRes.userActionPrompt ||
                res.userActionPrompt ||
                'Active Flow task still requires reconciliation before submitting a new branch.'
            );
          }
        }
        if (
          (res.state === 'running' || isTransientPollTimeout(res)) &&
          !hasValidFlowHandle(res.executionHandle)
        ) {
          const recovered = await recoverFlowExecutionHandle(adapter, submitPayload);
          if (recovered) {
            res = { ...res, executionHandle: recovered };
          } else {
            res = {
              success: false,
              state: 'needs_reconciliation',
              errorCode: 'FLOW_SUBMISSION_HANDLE_MISSING',
              stage: 'submit',
              error: 'Flow accepted or may have accepted the submission, but its handle was missing and could not be recovered from the same Flow tab/project. No poll or duplicate submission was attempted.',
              userActionPrompt: 'Check the selected Flow tab for an existing generation. Reconcile it before running this node again.',
            };
          }
        }
        let pollTimeoutRetries = 0;
        while (
          (res.state === 'running' || (isTransientPollTimeout(res) && pollTimeoutRetries < 5)) &&
          Date.now() < deadline
        ) {
          if (!hasValidFlowHandle(res.executionHandle)) {
            res = {
              success: false,
              state: 'needs_reconciliation',
              errorCode: 'FLOW_SUBMISSION_HANDLE_MISSING',
              stage: 'submit',
              error: 'Flow reported a running task without a valid result handle. No poll or duplicate submission was attempted; inspect the Flow tab and reconcile the active task.',
            };
            break;
          }
          if (isTransientPollTimeout(res)) pollTimeoutRetries += 1;
          else pollTimeoutRetries = 0;
          await new Promise(resolve=>setTimeout(resolve,3000));
          res=await adapter.getJobStatus(res.executionHandle);
        }
        if (!res.success || res.state!=='completed' || !res.outputs || res.outputs.length === 0) {
          throw new Error(res.error || res.userActionPrompt || 'Flow generation did not return valid outputs.');
        }
        const firstOutput = res.outputs[0];
        const expectedMimePrefix = (cfg.mediaType || 'Image') === 'Video' ? 'video/' : 'image/';
        const validUrl =
          typeof firstOutput?.url === 'string' &&
          firstOutput.url.trim().length > 0 &&
          (!/^(blob:|data:text\/html)/i.test(firstOutput.url) || (!!res.downloadReceipt && res.downloadReceipt.bytes>0 && /^blob:https:\/\/flow\.google\.com\//.test(firstOutput.url)));
        const validMime =
          !firstOutput?.mimeType || /^(image|video)\//i.test(firstOutput.mimeType);
        if (!validUrl || !validMime) {
          throw new Error(
            `FLOW_INVALID_OUTPUT: expected image/* or video/* output, got mime=${firstOutput?.mimeType || 'unknown'}`
          );
        }
        {
          return {
            url: firstOutput.url,
            mimeType: firstOutput.mimeType || ((cfg.mediaType||'Image')==='Video'?'video/mp4':'image/png'),
            executionHandle: res.executionHandle,
            downloadReceipt: res.downloadReceipt,
          };
        }

      }

      // 2. ChatGPT Node
      case 'chatgpt': {
        const prompt = resolvePrompt(inputs.prompt || cfg.prompt || '');
        if (!prompt.trim()) throw new Error('Prompt is required for ChatGPT');
        const adapter = providerRegistry.get('chatgpt');
        const res = await adapter.submit({
          jobId: `chatgpt_wf_${Date.now()}`,
          itemId: `item_${Date.now()}`,
          prompt,
          mediaType: 'Image',
          model: cfg.model || 'dall-e-3',
          ratio: cfg.ratio || '16:9',
        });
        if (!res.success || !res.outputs || res.outputs.length === 0) {
          throw new Error(res.error || res.userActionPrompt || 'ChatGPT generation did not return valid outputs.');
        }
        if (cfg.a1Product?.jobId && (cfg.mediaType || 'Video') === 'Video') {
          return {
            url: res.outputs[0].url,
            mimeType: res.outputs[0].mimeType || 'video/mp4',
            executionHandle: res.executionHandle,

          };
        }
        return res.outputs[0].url;
      }

      // 3. Grok Node
      case 'grok': {
        const prompt = resolvePrompt(inputs.prompt || cfg.prompt || '');
        if (!prompt.trim()) throw new Error('Prompt is required for Grok');
        const adapter = providerRegistry.get('grok');
        const res = await adapter.submit({
          jobId: `grok_wf_${Date.now()}`,
          itemId: `item_${Date.now()}`,
          prompt,
          mediaType: cfg.mediaType || 'Image',
          model: cfg.model || 'grok-2-image',
          ratio: cfg.ratio || '16:9',
        });
        if (!res.success || !res.outputs || res.outputs.length === 0) {
          throw new Error(res.error || res.userActionPrompt || 'Grok generation did not return valid outputs.');
        }
        return res.outputs[0].url;
      }

      // 4. Gemini Node
      case 'gemini': {
        const prompt = resolvePrompt(inputs.prompt || cfg.prompt || '');
        if (!prompt.trim()) throw new Error('Prompt is required for Gemini');
        const adapter = providerRegistry.get('gemini');
        const res = await adapter.submit({
          jobId: `gemini_wf_${Date.now()}`,
          itemId: `item_${Date.now()}`,
          prompt,
          mediaType: 'Image',
          model: cfg.model || 'imagen-3.0-generate-002',
          ratio: cfg.ratio || '16:9',
        });
        if (!res.success || !res.outputs || res.outputs.length === 0) {
          throw new Error(res.error || res.userActionPrompt || 'Gemini generation did not return valid outputs.');
        }
        return res.outputs[0].url;
      }

      // 5. Muse Node
      case 'muse': {
        const prompt = resolvePrompt(inputs.prompt || cfg.prompt || '');
        if (!prompt.trim()) throw new Error('Prompt is required for Muse');
        const adapter = providerRegistry.get('muse');
        const uid = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID().slice(0, 8) : `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        let res = await adapter.submit({
          jobId: `muse_wf_${uid}`,
          itemId: `item_${uid}`,
          prompt,
          mediaType: cfg.mediaType || 'Video',
          model: cfg.model || 'spark-1.3',
          refMedia: references,
          options: {fps:cfg.fps || 'default',resolution:cfg.resolution || 'default',voice:cfg.voice || 'default',nodeId:cfg.nodeId},
          duration: cfg.duration || '10s',
          ratio: cfg.ratio || '9:16',
        });
        let pollRetries = 0;
        let lastReportedMuseStage = '';
        const isTransientMuseReconnect = (r: any) =>
          r?.state === 'needs_reconciliation' &&
          /MUSE_POLL_TIMEOUT|MUSE_BRIDGE_DISCONNECTED|FLOW_EXTENSION_CONTEXT_INVALIDATED|MUSE_BRIDGE_POLL_FAILED/i.test(
            String(r?.errorCode || r?.error || '')
          );
        // Muse performs several internal steps (reference review, anchor generation,
        // multiple takes, frame checks and stitching). Its UI task may legitimately
        // outlive the generic workflow timeout, so keep polling until Muse returns a
        // terminal state. A disconnected tab or explicit reconciliation result still
        // exits through the existing error path; do not resubmit the prompt.
        while (res.state === 'running' || (isTransientMuseReconnect(res) && pollRetries < 10)) {
          if (isTransientMuseReconnect(res)) {
            pollRetries += 1;
            ctx.onNodeUpdate?.(cfg.nodeId || 'muse', 'running', undefined, undefined, 'Mất kết nối tạm thời tới extension; Muse có thể vẫn đang xử lý — đang thử kết nối lại...');
          } else {
            pollRetries = 0;
            const museStage = String(res.stage || '');
            if (museStage && museStage !== lastReportedMuseStage) {
              lastReportedMuseStage = museStage;
              ctx.onNodeUpdate?.(cfg.nodeId || 'muse', 'running', undefined, undefined, `Muse đang xử lý: ${museStage.replace(/_/g, ' ')}`);
            }
          }
          await new Promise(resolve => setTimeout(resolve, isTransientMuseReconnect(res) ? 5000 : 3000));
          res = await adapter.getJobStatus(res.executionHandle);
        }
        if (!res.success || res.state !== 'completed' || !res.outputs || res.outputs.length === 0) {
          const detail = res.error || res.userActionPrompt || `state=${res.state || 'unknown'}`;
          const codePrefix = res.errorCode ? `${res.errorCode}: ` : '';
          throw new Error(`[${res.stage || 'poll'}] ${codePrefix}${detail}`);
        }
        return res.outputs[0].url;
      }

      // 6. AI Agent Node (Real LLM call when configured, or transparent fallback)
      case 'ai_agent': {
        const inputPrompt = resolvePrompt(inputs.text || cfg.prompt || '');
        if (cfg.useAi === false) {
          return inputPrompt; // Pass-through
        }

        const settings = await getSettings();
        const task = cfg.task || 'enhance';

        // Check if OpenAI API key is available for real LLM execution
        if (settings.apiKeys?.openai) {
          try {
            const resp = await fetch('https://api.openai.com/v1/chat/completions', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${settings.apiKeys.openai}`,
              },
              body: JSON.stringify({
                model: 'gpt-4o',
                messages: [
                  {
                    role: 'system',
                    content: `You are an expert AI prompt engineer and creative director. Task: ${task}. Provide high-quality prompt output without conversational preamble.`,
                  },
                  { role: 'user', content: inputPrompt },
                ],
              }),
            });
            if (resp.ok) {
              const json = await resp.json();
              return json.choices?.[0]?.message?.content?.trim() || inputPrompt;
            }
          } catch (e) {
            console.warn('[AI Agent] OpenAI call failed, falling back to algorithmic enhancement:', e);
          }
        }

        // Algorithmic Enhancement mode with explicit indicator
        return `[Algorithmic Enhancement - ${task.toUpperCase()}]: ${inputPrompt}, ultra-detailed 8k resolution, cinematic lighting, 85mm portrait lens, photorealistic textures, masterwork composition`;
      }

      // 7. Text Node
      case 'text': {
        const text=resolvePrompt(cfg.text || inputs.text || '');
        return cfg.multiPrompt ? text.split(/\r?\n---\r?\n/).map(v=>v.trim()).filter(Boolean) : text;
      }

      // 8. Text Extract Node
      case 'text_extract': {
        const sourceText = String(inputs.text || cfg.sourceText || '');
        const mode = cfg.mode || 'marker';

        if (mode === 'marker') {
          const markerStart = cfg.markerStart || '{{';
          const markerEnd = cfg.markerEnd || '}}';
          const sIdx = sourceText.indexOf(markerStart);
          if (sIdx !== -1) {
            const eIdx = sourceText.indexOf(markerEnd, sIdx + markerStart.length);
            if (eIdx !== -1) {
              return sourceText.substring(sIdx + markerStart.length, eIdx).trim();
            }
          }
          throw new Error(`Text Extract: Marker '${markerStart}...${markerEnd}' not found in source text.`);
        }

        if (mode === 'regex') {
          try {
            const re = new RegExp(cfg.regex || '.*', cfg.regexFlags || 'i');
            const match = sourceText.match(re);
            if (match) return match[1] || match[0];
            throw new Error(`Text Extract: Regex pattern '${cfg.regex}' did not match source text.`);
          } catch (e: any) {
            throw new Error(`Text Extract regex error: ${e.message}`);
          }
        }

        if (mode === 'json_path') {
          try {
            const parsed = JSON.parse(sourceText);
            const key = cfg.jsonKey || 'text';
            if (parsed[key] !== undefined) return String(parsed[key]);
            throw new Error(`Text Extract: JSON key '${key}' not found.`);
          } catch (e: any) {
            throw new Error(`Text Extract JSON parse error: ${e.message}`);
          }
        }

        return sourceText;
      }

      // 9. Reference Media Node
      case 'reference_media': {
        if (cfg.mediaId) {
          const stored = await db.media.get(String(cfg.mediaId));
          if (!stored?.data) throw new Error('The selected start image is missing from this browser. Replace it again before running the workflow.');
          return await storedBlobToDataUrl(stored.data);
        }
        const media = cfg.mediaUrl || inputs.media;
        if (!media) throw new Error('Reference Media Node requires an image or video file.');
        return media;
      }

      // 10. Wait Node
      case 'wait': {
        const seconds = Math.max(0,Math.min(cfg.seconds ?? 3,60));
        await new Promise((r) => setTimeout(r, seconds * 1000));
        return inputs.input || true;
      }

      // 11. Download Node (Real download execution + Receipt)
      case 'download': {
        const media=inputs.url||inputs.input||cfg.url;
        const targetUrl=typeof media==='string'?media:media?.outputUrl||media?.url;
        if(!targetUrl)throw Error('Download Node: No media URL provided to download.');
        const extension=targetUrl.startsWith('data:image/jpeg')?'jpg':targetUrl.startsWith('data:image/webp')?'webp':targetUrl.startsWith('data:video/')||media?.outputBlob?.type?.startsWith('video/')?'webm':targetUrl.match(/\.(mp4|webm|png|jpg|jpeg|webp)(?:[?#]|$)/i)?.[1]||'png';
        const filename=(cfg.pattern||'wf_export')+'_'+Date.now()+'.'+extension;
        if(typeof chrome!=='undefined'&&typeof chrome.downloads?.download==='function'){
          const receipt=await downloadVerifiedVideo(targetUrl,filename);return {...receipt,downloaded:true,url:targetUrl,timestamp:Date.now()};
        }
        if(typeof document==='undefined')throw Error('DOWNLOAD_BROWSER_REQUIRED');
        const a=document.createElement('a');a.href=targetUrl;a.download=filename;a.click();
        return {downloaded:false,initiated:true,verification:'Browser download requested; completion is not observable from this page',filename,url:targetUrl};
      }

      // 12. Merge Videos Node (Real Sequential Concatenation)
      case 'merge_videos': {
        const v1 = inputs.video1 || inputs.input;
        const v2 = inputs.video2;
        if (!v1 || !v2) {
          throw new Error('Merge Videos Node requires at least two distinct video inputs (video1 and video2).');
        }

        const clips = [String(v1), String(v2)].filter(Boolean);
        if (typeof document !== 'undefined' && typeof MediaRecorder !== 'undefined') {
          const { VideoMergeEngine } = await import('../tools/videoMergeEngine');
          return await VideoMergeEngine.mergeSequential(clips, {
            width: cfg.width || 640,
            height: cfg.height || 360,
            keepAudio: cfg.keepAudio !== false,
          });
        }

        throw new Error('VIDEO_MERGE_BROWSER_REQUIRED');
      }

      // 13. Telegram Node (Real Telegram Bot API or explicit [Dry Run])
      case 'telegram': {
        const message = resolvePrompt(inputs.text || cfg.message || 'Notification from AI Workflow Studio');
        const isDryRun = cfg.dryRun === true;

        if (isDryRun) {
          return {
            sent: false,
            dryRun: true,
            label: '[Dry Run - User Simulated]',
            message,
            chatId: cfg.chatId || 'dry_run_channel',
          };
        }

        const settings = await getSettings();
        const botToken = cfg.botToken || settings.telegramBotToken;
        const chatId = cfg.chatId || settings.telegramChatId;

        if (!botToken || !chatId) {
          throw new Error('Telegram Node: Bot Token and Chat ID are required for live sending. Enable "Dry Run" in node settings to simulate.');
        }

        const image=inputs.image?.outputUrl||inputs.image?.url||inputs.image;
        let body:any=image ? {chat_id:chatId,photo:image,caption:message} : {chat_id:chatId,text:message};
        let headers:Record<string,string>|undefined={'Content-Type':'application/json'};
        if(typeof image==='string'&&/^(data:|blob:)/.test(image)){
          const blob=await (await fetch(image)).blob();const form=new FormData();form.append('chat_id',chatId);form.append('caption',message);form.append('photo',blob,'workflow-image.png');body=form;headers=undefined;
        }else body=JSON.stringify(body);
        const resp = await fetch(`https://api.telegram.org/bot${botToken}/${image?'sendPhoto':'sendMessage'}`, {
          method: 'POST',
          headers,
          body,
        });

        if (!resp.ok) {
          const errData = await resp.json().catch(() => ({}));
          throw new Error(`Telegram API Error: ${errData.description || resp.statusText}`);
        }

        const json = await resp.json();
        return {
          sent: true,
          dryRun: false,
          messageId: json.result?.message_id,
          chatId,
        };
      }

      // 14. Note / Group Node
      case 'note_group': {
        return { title: cfg.title || 'Note', text: cfg.text || '' };
      }

      // 15. Transform Node (Real Pixel-Level HTML5 Canvas Resize, Crop, Rotate, Format Convert)
      case 'transform': {
        const inputImg = inputs.image || inputs.input;
        if (!inputImg) throw new Error('Transform Node: No image provided to transform.');

        if (typeof document !== 'undefined') {
          const { TransformEngine } = await import('../tools/transformEngine');
          return await TransformEngine.process(String(inputImg), {
            operation: cfg.operation || 'resize',
            width: cfg.width || 800,
            height: cfg.height || 600,
            cropX: cfg.cropX || 0,
            cropY: cfg.cropY || 0,
            cropWidth: cfg.cropWidth,
            cropHeight: cfg.cropHeight,
            rotationDegrees: cfg.rotationDegrees || 90,
            format: cfg.format || 'image/png',
          });
        }

        throw new Error('TRANSFORM_BROWSER_REQUIRED');
      }

      // 16. Condition Node (Branching True / False)
      case 'condition': {
        const valA = String(inputs.input || cfg.valueA || '');
        const valB = String(cfg.valueB || '');
        const op = cfg.operator || 'equals';

        let conditionMet = false;
        if (op === 'equals') conditionMet = valA.trim().toLowerCase() === valB.trim().toLowerCase();
        else if (op === 'contains') conditionMet = valA.includes(valB);
        else if (op === 'not_empty') conditionMet = valA.trim().length > 0;

        return {
          conditionMet,
          value: valA,
        };
      }

      // 17. Merge Data Node
      case 'merge_data': {
        const arr = [];
        for (const [k, v] of Object.entries(inputs)) {
          if (v !== undefined) arr.push(...(Array.isArray(v)?v:[v]));
        }
        return arr;
      }

      // 18. Output Node
      case 'output': {
        const out = inputs.input !== undefined ? inputs.input : inputs.text !== undefined ? inputs.text : inputs.media;
        if (out === undefined) {
          throw new Error('Output Node: Received empty/undefined input from upstream nodes.');
        }
        if (cfg.a1Product?.jobId && out && typeof out === 'object' && (out.url || out.outputUrl)) return out;
        return {
          output: out,
          timestamp: Date.now(),
        };
      }

      default:
        return inputs.input || null;
    }
  }
}

