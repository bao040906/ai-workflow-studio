import {agentAction,tickFileAgent,restoreFileAgentWatch} from '../integrations/fileAgent/worker';
import { attachFlowFileInPage, normalizeFlowUploadResult, readFlowAsbImageInPage, readFlowFileAttachStatusInPage } from '../providers/flow/mediaTransport';
import {activateFlowGenerate} from '../providers/flow/activateGenerate';
import {activateNativeFlowGenerate,nativeFlowProjectUrl} from '../providers/flow/nativeGenerate';
import {activateNativeFlowUpload} from '../providers/flow/nativeUpload';
import {exportFlowVideoInPage,observeFlowExport,observeNamedFlowExport} from '../providers/flow/exportVideo';
/**
 * Chrome Extension Manifest V3 Background Service Worker
 * Coordinates background queues, watchdog reconciliation, tab communications, and MCP sync.
 */

import { queueEngine } from '../queue/queueEngine';
import { mcpConsumer } from '../integrations/mcpConsumer';
import { db } from '../storage/db';
import {FlowAdapter} from '../providers/flowAdapter';
import {MuseAdapter} from '../providers/museAdapter';
import { pipelineRunStore } from '../pipeline/pipelineRunStore';

const MCP_BRIDGE_URL = 'http://127.0.0.1:8765';
const flowExports=new Map<string,Promise<any>>();
const webFlowAdapter=new FlowAdapter();
const webMuseAdapter=new MuseAdapter();
chrome.runtime.onMessageExternal.addListener((message,sender,sendResponse)=>{
  const senderBase=sender.url?.split('?')[0]||'';
  const allowedExternal=[
    'http://127.0.0.1:5174/canvas.html',
    'https://ai-workflow-studio-canvas.ngocjbaor-1619.chatgpt.site/canvas',
    'https://ai-workflow-studio-canvas.ngocjbaor-1619.chatgpt.site/canvas.html',
  ];
  if(!allowedExternal.includes(senderBase)){
    sendResponse({success:false,errorCode:'FLOW_WEB_ORIGIN_REJECTED',stage:'bridge',error:'FLOW_WEB_ORIGIN_REJECTED'});return false;
  }
  const action=message?.action;
  console.info('[Background ExternalBridge]',JSON.stringify({action,origin:senderBase}));
  const task=action==='FLOW_WEB_STATUS'?webFlowAdapter.getStatus(message.payload)
    :action==='FLOW_WEB_SUBMIT'?webFlowAdapter.submit(message.payload)
    :action==='FLOW_WEB_POLL'?webFlowAdapter.getJobStatus(message.payload)
    :action==='MUSE_WEB_STATUS'?webMuseAdapter.getStatus(message.payload)
    :action==='MUSE_WEB_SUBMIT'?webMuseAdapter.submit(message.payload)
    :action==='MUSE_WEB_POLL'?webMuseAdapter.getJobStatus(message.payload)
    :null;
  if(!task){sendResponse({success:false,errorCode:'FLOW_WEB_ACTION_REJECTED',stage:'bridge',error:'FLOW_WEB_ACTION_REJECTED'});return false;}
  task.then(sendResponse).catch((error:any)=>sendResponse({success:false,state:'needs_user_action',errorCode:'FLOW_BRIDGE_EXECUTION_FAILED',stage:'bridge',error:error.message}));
  return true;
});

// 1. COLD-START RECOVERY: Run strictly ONCE on service worker startup / install
let isColdStartDone = false;
async function performColdStartRecovery() {
  if (isColdStartDone) return;
  isColdStartDone = true;
  console.log('[Background] Performing Cold-Start Queue Reconciliation once...');
  await queueEngine.waitForReady();
}

// Perform initial recovery on script load / startup
performColdStartRecovery().catch(console.error);
if (typeof chrome !== 'undefined' && chrome.runtime) {
  chrome.runtime.onStartup?.addListener(performColdStartRecovery);
  chrome.runtime.onInstalled?.addListener(() => {
    performColdStartRecovery();
    void chrome.tabs.query({url:['https://ai-workflow-studio-canvas.ngocjbaor-1619.chatgpt.site/*','http://127.0.0.1:5174/*']}).then(tabs=>Promise.all(tabs.filter(t=>t.id&&/\/canvas(?:\.html)?(?:[?#]|$)/.test(t.url||'')).map(tab=>chrome.scripting.executeScript({target:{tabId:tab.id!},files:['canvas-bridge-content.js']})))).catch(console.warn);
    void chrome.tabs.query({url:'https://flow.google.com/project/*'}).then(tabs=>Promise.all(tabs.filter(t=>t.id).map(tab=>chrome.scripting.executeScript({target:{tabId:tab.id!},files:['content.js']})))).catch(console.warn);
    console.log('[Background] AI Workflow Studio installed.');
    try {
      if (chrome.sidePanel?.setPanelBehavior) {
        chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
      }
    } catch (err) {
      console.warn('[Background] sidePanel API not available:', err);
    }

    // Periodic watchdog: runs every 1 minute
    chrome.alarms.create('QUEUE_WATCHDOG', { periodInMinutes: 1 });
  });

  // Watchdog Handler: Periodic active check and MCP Consumer loop
  chrome.alarms?.onAlarm?.addListener(async (alarm) => {
    if (alarm.name === 'QUEUE_WATCHDOG') {
      // 1. ACTIVE WATCHDOG: Only check true timeouts (> 15m), DO NOT interrupt valid running tasks
      await queueEngine.activeWatchdogCheck();

      // 2. Poll MCP Bridge for pending external tasks via robust consumer
      await mcpConsumer.syncPendingTasks().catch(error => console.warn("MCP bridge unavailable", error));
    }
  });
}

/**
 * Consumer for MCP Bridge (exports for compatibility and manual sync)
 */
export async function syncMCPBridgeTasks() {
  await mcpConsumer.syncPendingTasks();
}

// Runtime Message Router
chrome.runtime.onMessage.addListener(function handleRuntimeMessage(message, sender, sendResponse): boolean | void {
  const { action, payload } = message || {};

  if (/^(A1|A2)_AGENT_/.test(action || '') && sender.id === chrome.runtime.id && sender.url?.startsWith('chrome-extension://'+chrome.runtime.id+'/')) {
    if(action==='A2_AGENT_EXPORT') return handleRuntimeMessage({action:'PIPELINE_EXPORT_APPROVED_1080',payload},sender,sendResponse);
    agentAction(action,payload).then(result=>sendResponse({success:true,...result})).catch(error=>sendResponse({success:false,error:error.message}));return true;
  }
  switch (action) {
    case 'FLOW_EXPORT_VIDEO': {
      if(!sender.tab?.id||!sender.url?.startsWith('https://flow.google.com/')||!/^snap_[\w-]+$/.test(payload?.token||'')){sendResponse({success:false,error:'FLOW_EXPORT_INVALID_SENDER'});return false;}
      const key=sender.tab.id+':'+payload.token;
      if(!flowExports.has(key)){
        if(flowExports.size>=100){sendResponse({success:false,error:'FLOW_EXPORT_SESSION_LIMIT'});return false;}
        const tabId=sender.tab.id;
        const observeExport=payload.original?observeNamedFlowExport:observeFlowExport;
        const exportTask=observeExport(tabId,payload.title,async()=>{
          const native=!payload.original && chrome.runtime.getManifest().permissions?.includes('debugger');
          const results=await chrome.scripting.executeScript({target:{tabId},world:'MAIN',func:exportFlowVideoInPage,args:[payload.token,!!native,!!payload.original]});
          // exportFlowVideoInPage has already opened Download > 1080p and
          // validated that the option is available. The native driver performs
          // its own stricter live DOM/visibility/project checks immediately
          // before clicking it. Do not gate that real click on a serialized
          // readiness flag: Flow can rerender its React menu between the two
          // script injections and make that flag stale or absent.
          if(native)await activateNativeFlowGenerate(tabId,nativeFlowProjectUrl(sender.url!,payload.projectId),payload.token);
          return results;
        });
        flowExports.set(key,exportTask);
        void exportTask.catch(()=>flowExports.delete(key));
      }
      flowExports.get(key)!.then(receipt=>sendResponse({success:true,receipt})).catch(error=>sendResponse({success:false,error:error.message}));return true;
    }
    case 'FLOW_ACTIVATE_GENERATE': {
      if(!sender.tab?.id||!sender.url?.startsWith('https://flow.google.com/')){sendResponse({success:false,error:'FLOW_ACTIVATION_INVALID_SENDER'});return false;}
      const useDebugger=!!chrome.runtime.getManifest().permissions?.includes('debugger');
      console.info('[Background Flow] FLOW_ACTIVATE_GENERATE',JSON.stringify({tabId:sender.tab.id,projectId:payload?.projectId,useDebugger}));
      if(useDebugger){
        let targetUrl:string;
        try{targetUrl=nativeFlowProjectUrl(sender.url,payload?.projectId);}catch(error:any){sendResponse({success:false,error:error.message});return false;}
        activateNativeFlowGenerate(sender.tab.id,targetUrl,undefined,payload?.prompt).then(result=>{
          console.info('[Background Flow] Native generate result',JSON.stringify({tabId:sender.tab?.id,attempted:result.attempted}));
          sendResponse({success:result.attempted});
        }).catch(error=>{
          console.warn('[Background Flow] Native generate failed',JSON.stringify({tabId:sender.tab?.id,error:error.message}));
          sendResponse({success:false,error:error.message});
        });
        return true;
      }
      chrome.scripting.executeScript({target:{tabId:sender.tab.id},world:'MAIN',func:activateFlowGenerate})
        .then(results=>sendResponse({success:results[0]?.result?.attempted===true}))
        .catch(error=>sendResponse({success:false,error:error.message}));
      return true;
    }
    case 'FLOW_READ_ASB_IMAGE': {
      if (!sender.tab?.id || !sender.url?.startsWith('https://flow.google.com/')) {
        sendResponse({success:false,error:'FLOW_REFERENCE_INVALID_SENDER'}); return false;
      }
      chrome.scripting.executeScript({target:{tabId:sender.tab.id},world:'MAIN',func:readFlowAsbImageInPage,args:[payload.url]})
        .then(results=>sendResponse({success:true,result:results[0]?.result}))
        .catch(error=>sendResponse({success:false,error:error.message}));
      return true;
    }
    case 'FLOW_ATTACH_FILE': {
      if (!sender.tab?.id || !sender.url?.startsWith('https://flow.google.com/')) {
        sendResponse({success:false,error:'FLOW_UPLOAD_INVALID_SENDER'}); return false;
      }
      const tabId=sender.tab.id;
      const uploadId=`aiws-flow-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      // Flow's file upload control can silently ignore synthetic file input
      // changes while its project tab is backgrounded. Bring the exact sender
      // tab forward before invoking the ordinary page upload flow.
      chrome.tabs.update(tabId,{active:true},()=>{
        const activationError=chrome.runtime.lastError;
        if(activationError){sendResponse({success:false,error:`FLOW_TAB_ACTIVATE_FAILED: ${activationError.message||activationError}`});return;}
        (async()=>{
          const [injected]=await chrome.scripting.executeScript({target:{tabId},world:'MAIN',func:attachFlowFileInPage,args:[payload.file,uploadId]});
          let status=injected?.result ?? undefined;
          // Flow only creates its hidden file input after a trusted click on
          // the visible upload control. Reuse an existing input first; if the
          // page-world synthetic click left us waiting, make one guarded CDP
          // click on that exact control and project.
          if(status?.state==='waiting_input'){
            await new Promise(resolve=>setTimeout(resolve,180));
            const [observed]=await chrome.scripting.executeScript({target:{tabId},world:'MAIN',func:readFlowFileAttachStatusInPage,args:[uploadId,false]});
            status=observed?.result ?? status;
            if(status?.state==='waiting_input')await activateNativeFlowUpload(tabId,sender.url!);
          }
          const deadline=Date.now()+7000;
          while(!status||status.state==='waiting_input'){
            if(Date.now()>=deadline)throw Error('FLOW_FILE_INPUT_NOT_CREATED: timed out waiting for the Flow upload control to accept the image.');
            const [observed]=await chrome.scripting.executeScript({target:{tabId},world:'MAIN',func:readFlowFileAttachStatusInPage,args:[uploadId,false]});
            status=observed?.result ?? undefined;
            if(status?.state==='failed')throw Error(status.error||'FLOW_FILE_INPUT_NOT_CREATED');
            if(status?.state!=='dispatched')await new Promise(resolve=>setTimeout(resolve,120));
          }
          if(status.state!=='dispatched')throw Error(status.error||'FLOW_FILE_INPUT_NOT_CREATED');
          await chrome.scripting.executeScript({target:{tabId},world:'MAIN',func:readFlowFileAttachStatusInPage,args:[uploadId,true]}).catch(()=>{});
          return normalizeFlowUploadResult(status,payload.file?.name);
        })().then(result=>sendResponse({success:true,result})).catch(error=>sendResponse({success:false,error:error.message}));
      });
      return true;
    }
    case 'PING':
      sendResponse({ success: true, timestamp: Date.now() });
      break;

    case 'OPEN_FULL_PAGE':
      if (payload?.url) {
        chrome.tabs.create({ url: payload.url==='workflow.html'?`http://127.0.0.1:5174/canvas.html?aiwsExtensionId=${chrome.runtime.id}`:chrome.runtime.getURL(payload.url) });
        sendResponse({ success: true });
      }
      break;

    case 'TRIGGER_MCP_SYNC':
      syncMCPBridgeTasks().then(() => sendResponse({ success: true }));
      return true;

    // --- Background QueueEngine Command Router ---
    case 'QUEUE_SUBMIT_JOB':
      queueEngine
        .submitJob(payload)
        .then((job) => sendResponse({ success: true, job }))
        .catch((err) => sendResponse({ success: false, error: err.message }));
      return true;

    // A1-04: durable, idempotent handoff from a selected Sheet row to one video job.
    case 'PIPELINE_SUBMIT_PRODUCT_JOB': {
      void (async () => {
        const item = payload || {};
        const required = ['source', 'sku', 'batchId', 'jobId', 'idempotencyKey', 'prompt', 'imageUrl', 'imageHash'];
        if (required.some(key => typeof item[key] !== 'string' || !item[key].trim())) {
          throw new Error('PIPELINE_PRODUCT_JOB_INVALID');
        }
        if (!['flow', 'muse'].includes(item.provider)) throw new Error('PIPELINE_PROVIDER_INVALID');
        if (!Array.isArray(item.refMediaIds) || item.refMediaIds.length !== 1 || typeof item.refMediaIds[0] !== 'string') {
          throw new Error('PIPELINE_REFERENCE_IMAGE_REQUIRED');
        }
        if (!/^pjob_[A-Za-z0-9_-]{8,100}$/.test(item.jobId)) throw new Error('PIPELINE_JOB_ID_INVALID');

        const { run } = await pipelineRunStore.createOrGet({
          source: item.source,
          sku: item.sku,
          batchId: item.batchId,
          catalogItemId: item.catalogItemId,
          provider: item.provider,
          jobId: item.jobId,
          idempotencyKey: item.idempotencyKey,
          state: 'SELECTED',
          productUrl: item.productUrl,
          imageUrl: item.imageUrl,
          imageHash: item.imageHash,
          promptVersion: item.promptVersion,
        });

        const job = await queueEngine.submitJob({
          owner: 'catalog',
          label: `A1 · ${item.sku} · ${item.provider}`,
          prompts: [item.prompt],
          provider: item.provider,
          mediaType: 'Video',
          model: item.model,
          ratio: item.ratio || '9:16',
          duration: item.duration || 'default',
          quantity: 1,
          refMode: 'all',
          refMediaIds: item.refMediaIds,
          autoDownload: item.autoDownload === true,
          id: item.jobId,
          settings: {
            pipelineRunId: run.id,
            source: item.source,
            sku: item.sku,
            batchId: item.batchId,
            idempotencyKey: item.idempotencyKey,
            productUrl: item.productUrl,
            imageUrl: item.imageUrl,
            imageHash: item.imageHash,
            promptVersion: item.promptVersion,
          },
        });

        const queuedRun = run.state === 'SELECTED'
          ? await pipelineRunStore.transition(run.id, 'QUEUED', {
            imageHash: item.imageHash,
            promptVersion: item.promptVersion,
          })
          : run;
        return { success: true, run: queuedRun, job };
      })()
        .then(sendResponse)
        .catch((err: any) => sendResponse({ success: false, error: err?.message || 'PIPELINE_PRODUCT_JOB_FAILED' }));
      return true;
    }

    // A2-02: only an explicitly approved Flow draft may enter the 1080p export path.
    case 'PIPELINE_EXPORT_APPROVED_1080': {
      void (async () => {
        const runId = String(payload?.runId || '');
        let run = await pipelineRunStore.getById(runId);
        if (!run) throw new Error('PIPELINE_RUN_NOT_FOUND');
        if (run.approvalState !== 'approved' || !['APPROVED', 'WAITING_1080', 'RETRYABLE_ERROR'].includes(run.state)) {
          throw new Error('A2_APPROVAL_REQUIRED');
        }
        if (run.provider !== 'flow') throw new Error('A2_FLOW_PROVIDER_REQUIRED');
        if (run.state === 'RETRYABLE_ERROR' && run.resumeState === 'WAITING_1080') run = await pipelineRunStore.retry(run.id);
        if (run.state === 'APPROVED') run = await pipelineRunStore.transition(run.id, 'WAITING_1080');
        const handle = run.executionHandle;
        if (!handle || !Number.isInteger(handle.tabId) || !/^snap_[\w-]+$/.test(handle.resultIdentifier || '') || !handle.projectId) {
          await pipelineRunStore.markReconciliationRequired(run.id, {
            code: 'FLOW_JOB_NOT_FOUND', stage: 'WAITING_1080', retryable: false,
            message: 'Approved Flow draft is missing its durable export handle; inspect the matching Canvas branch before retrying.',
          });
          throw new Error('A2_FLOW_EXPORT_HANDLE_MISSING');
        }
        const tab = await chrome.tabs.get(handle.tabId);
        const tabUrl = String(tab.url || '');
        const projectMatch = tabUrl.match(/https:\/\/flow\.google\.com\/project\/([\w-]+)/);
        if (!projectMatch || projectMatch[1] !== handle.projectId) {
          await pipelineRunStore.markReconciliationRequired(run.id, {
            code: 'FLOW_JOB_NOT_FOUND', stage: 'WAITING_1080', retryable: false,
            message: 'The original Flow project tab is no longer on the same project; open it and reconcile before exporting.',
          });
          throw new Error('A2_FLOW_PROJECT_TAB_MISMATCH');
        }
        let response: any;
        try {
          response = await chrome.tabs.sendMessage(handle.tabId, {
            action: 'EXPORT_FLOW_PRODUCT_1080', payload: { executionHandle: handle, sku: run.sku },
          });
        } catch (error: any) {
          throw new Error(`A2_FLOW_EXPORT_MESSAGE_FAILED: ${String(error?.message || error).slice(0, 240)}`);
        }
        const receipt = response?.receipt;
        if (!response?.success || !receipt || receipt.resolution !== '1080p' || !(Number(receipt.bytes) > 0) || typeof receipt.filename !== 'string') {
          throw new Error(String(response?.errorCode || 'A2_FLOW_EXPORT_RECEIPT_INVALID'));
        }
        run = await pipelineRunStore.transition(run.id, 'DOWNLOADED_1080', { video1080Path: receipt.filename });
        return { success: true, run, receipt };
      })()
        .then(sendResponse)
        .catch(async (error: any) => {
          const runId = String(payload?.runId || '');
          const run = await pipelineRunStore.getById(runId).catch(() => undefined);
          if (run && run.state === 'WAITING_1080') {
            await pipelineRunStore.markReconciliationRequired(run.id, {
              code: 'FLOW_EXPORT_NOT_READY', stage: 'WAITING_1080', retryable: false,
              message: String(error?.message || 'Flow export did not return a verifiable download receipt. Inspect Downloads and the Flow tile before retrying.'),
            }).catch(() => {});
          }
          sendResponse({ success: false, error: String(error?.message || 'A2_FLOW_EXPORT_FAILED') });
        });
      return true;
    }

    case 'QUEUE_GET_SNAPSHOT':
      queueEngine
        .waitForReady()
        .then(() => sendResponse({ success: true, jobs: queueEngine.getJobs() }))
        .catch((err) => sendResponse({ success: false, error: err.message }));
      return true;

    case 'QUEUE_PAUSE_JOB':
      queueEngine.pauseJob(payload?.jobId).then(success => sendResponse({success})).catch(err => sendResponse({success:false,error:err.message}));
      return true;

    case 'QUEUE_RESUME_JOB':
      queueEngine.resumeJob(payload?.jobId).then(success => sendResponse({success})).catch(err => sendResponse({success:false,error:err.message}));
      return true;

    case 'QUEUE_CANCEL_JOB':
      queueEngine.stopJob(payload?.jobId).then(success => sendResponse({success})).catch(err => sendResponse({success:false,error:err.message}));
      return true;

    case 'QUEUE_RETRY_FAILED':
      queueEngine
        .retryFailedItems(payload?.jobId)
        .then((success) => sendResponse({ success }))
        .catch((err) => sendResponse({ success: false, error: err.message }));
      return true;

    case 'QUEUE_RECONCILE_ITEM':
      queueEngine
        .reconcileItem(payload?.jobId, payload?.itemId, payload?.forceResubmit)
        .then((item) => sendResponse({ success: true, item }))
        .catch((err) => sendResponse({ success: false, error: err.message }));
      return true;

    case 'ENSURE_TAB_ACTIVE':
      if (payload?.urlPattern) {
        chrome.tabs.query({ url: payload.urlPattern }, (tabs) => {
          if (tabs.length > 0 && tabs[0].id) {
            chrome.tabs.update(tabs[0].id, { active: true });
            sendResponse({ success: true, tabId: tabs[0].id });
          } else {
            sendResponse({ success: false, error: 'TAB_NOT_FOUND' });
          }
        });
        return true;
      }
      break;

    case 'AIWS_CANVAS_BRIDGE': {
      const senderUrl = String(sender?.url || '');
      let parsed: URL;
      try {
        parsed = new URL(senderUrl);
      } catch {
        sendResponse({ success: false, errorCode: 'CANVAS_BRIDGE_SENDER_REJECTED', error: 'CANVAS_BRIDGE_SENDER_REJECTED' });
        return false;
      }
      const allowedOrigins = [
        'https://ai-workflow-studio-canvas.ngocjbaor-1619.chatgpt.site',
        'http://127.0.0.1:5174',
      ];
      if (!allowedOrigins.includes(parsed.origin) || !['/canvas', '/canvas.html'].includes(parsed.pathname)) {
        sendResponse({ success: false, errorCode: 'CANVAS_BRIDGE_SENDER_REJECTED', error: 'CANVAS_BRIDGE_SENDER_REJECTED' });
        return false;
      }
      const bridgeAction = payload?.bridgeAction;
      if (/^(A1|A2)_AGENT_/.test(bridgeAction || '')) {
        if(bridgeAction==='A2_AGENT_EXPORT') return handleRuntimeMessage({action:'PIPELINE_EXPORT_APPROVED_1080',payload:payload.payload},sender,sendResponse);
        agentAction(bridgeAction,payload.payload,sender.tab?.id).then(result=>sendResponse({success:true,...result})).catch(error=>sendResponse({success:false,error:error.message}));return true;
      }
      console.info('[Background CanvasBridge]', JSON.stringify({ origin: parsed.origin, bridgeAction, jobId: payload?.payload?.jobId, itemId: payload?.payload?.itemId }));
      if (bridgeAction === 'FLOW_BRIDGE_PING') {
        sendResponse({
          success: true,
          ready: true,
          origin: parsed.origin,
          extensionId: chrome.runtime.id,
          version: chrome.runtime.getManifest().version,
        });
        return false;
      }
      if (bridgeAction === 'FLOW_WEB_STATUS') {
        webFlowAdapter.getStatus(payload.payload).then(sendResponse).catch((err: any) => sendResponse({ success: false, errorCode: 'FLOW_STATUS_FAILED', stage: 'bridge', error: err.message }));
        return true;
      }
      if (bridgeAction === 'FLOW_WEB_SUBMIT') {
        webFlowAdapter.submit(payload.payload).then(sendResponse).catch((err: any) => sendResponse({ success: false, state: 'needs_user_action', errorCode: 'FLOW_BRIDGE_SUBMIT_FAILED', stage: 'bridge', error: err.message }));
        return true;
      }
      if (bridgeAction === 'FLOW_WEB_MEDIA') {
        const request=payload.payload;
        void (async()=>{
          const tab=await chrome.tabs.get(request.tabId);
          if(!tab.url?.startsWith('https://flow.google.com/project/')||new URL(tab.url).pathname!=='/project/'+request.projectId)throw Error('FLOW_MEDIA_PROJECT_MISMATCH');
          const [result]=await chrome.scripting.executeScript({target:{tabId:request.tabId},world:'MAIN',args:[request.url],func:async(url:string)=>{
            const target=new URL(url);
            if(target.origin!=='https://flow.google.com'||!target.pathname.startsWith('/asb/'))throw Error('FLOW_MEDIA_URL_REJECTED');
            const response=await fetch(target.href,{credentials:'include'});
            if(!response.ok)throw Error('FLOW_MEDIA_UNAVAILABLE');
            const blob=await response.blob();
            if(!/^(image|video)\//.test(blob.type)||!blob.size||blob.size>64*1024*1024)throw Error('FLOW_MEDIA_INVALID');
            return await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(Error('FLOW_MEDIA_READ_FAILED'));reader.readAsDataURL(blob);});
          }});
          sendResponse({success:true,dataUrl:result?.result});
        })().catch(error=>sendResponse({success:false,error:error.message}));
        return true;
      }
      if (bridgeAction === 'FLOW_WEB_POLL') {
        webFlowAdapter.getJobStatus(payload.payload).then(sendResponse).catch((err: any) => sendResponse({ success: false, state: 'needs_reconciliation', errorCode: 'FLOW_BRIDGE_POLL_FAILED', stage: 'bridge', error: err.message }));
        return true;
      }
      if (bridgeAction === 'MUSE_WEB_STATUS') {
        new MuseAdapter().getStatus(payload.payload).then(sendResponse).catch((err: any) => sendResponse({ ready: false, authenticated: false, errorCode: 'MUSE_BRIDGE_DISCONNECTED', details: err.message }));
        return true;
      }
      if (bridgeAction === 'MUSE_WEB_SUBMIT') {
        new MuseAdapter().submit(payload.payload).then(sendResponse).catch((err: any) => sendResponse({ success: false, state: 'needs_reconciliation', errorCode: 'MUSE_BRIDGE_SUBMIT_FAILED', stage: 'bridge', error: err.message }));
        return true;
      }
      if (bridgeAction === 'MUSE_WEB_POLL') {
        new MuseAdapter().getJobStatus(payload.payload).then(sendResponse).catch((err: any) => sendResponse({ success: false, state: 'needs_reconciliation', errorCode: 'MUSE_BRIDGE_POLL_FAILED', stage: 'bridge', error: err.message }));
        return true;
      }
      sendResponse({ success: false, errorCode: 'FLOW_WEB_ACTION_REJECTED', error: 'FLOW_WEB_ACTION_REJECTED' });
      return false;
    }

    default:
      sendResponse({ success: false, error: 'UNKNOWN_ACTION' });
  }

  return true;
});

chrome.alarms.onAlarm.addListener(alarm=>{if(alarm.name==='FILE_AGENT_WATCH')void tickFileAgent();});
chrome.downloads.onChanged.addListener(delta=>{if(delta.state?.current==='complete')void tickFileAgent();});
void restoreFileAgentWatch();
