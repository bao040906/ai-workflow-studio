import { attachFlowFileInPage, encodeFlowImage, isFlowAsbUrl, readFlowAsbImageInPage } from '../providers/flow/mediaTransport';
import {activateFlowGenerate} from '../providers/flow/activateGenerate';
import {activateNativeFlowGenerate,nativeFlowProjectUrl} from '../providers/flow/nativeGenerate';
import {exportFlowVideoInPage,observeFlowExport,readFlowExportVideoInPage} from '../providers/flow/exportVideo';
import {activateProviderTab} from '../providers/activateProviderTab';
import {isFlowExportToken} from '../providers/flow/exportToken';
import {readFlowVideoPreviewInPage} from '../providers/flow/videoPreview';
import {readFlowVideoBytes} from '../providers/flow/readVideoBytes';
/**
 * Chrome Extension Manifest V3 Background Service Worker
 * Coordinates background queues, watchdog reconciliation, tab communications, and MCP sync.
 */

import { queueEngine } from '../queue/queueEngine';
import { mcpConsumer } from '../integrations/mcpConsumer';
import { db } from '../storage/db';
import {FlowAdapter} from '../providers/flowAdapter';
import {MuseAdapter} from '../providers/museAdapter';
import { submitProductJob } from '../pipeline/productJobDispatcher';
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
    :action==='FLOW_WEB_READ_IMAGE'?webFlowAdapter.getImageDataUrl(message.payload?.url, message.payload?.tabId).then(dataUrl=>({success:true,dataUrl}))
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
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  const { action, payload } = message || {};

  switch (action) {
    case 'ACTIVATE_PROVIDER_TAB': {
      const provider=sender.url?.startsWith('https://flow.google.com/')?'flow':
        sender.url&&/^https:\/\/(?:[^/]+\.)?muse\.ai\//i.test(sender.url)?'muse':null;
      if(!sender.tab?.id||!provider){sendResponse({success:false,error:'PROVIDER_ACTIVATION_INVALID_SENDER'});return false;}
      activateProviderTab(sender.tab.id,provider,payload?.projectId)
        .then(()=>sendResponse({success:true})).catch(error=>sendResponse({success:false,error:error.message}));
      return true;
    }
    case 'FLOW_READ_VIDEO_PREVIEW': {
      if (!sender.tab?.id || !sender.url?.startsWith('https://flow.google.com/') || !isFlowExportToken(payload?.token)) {
        sendResponse({success:false,error:'FLOW_VIDEO_PREVIEW_INVALID_SENDER'}); return false;
      }
      chrome.scripting.executeScript({target:{tabId:sender.tab.id},world:'MAIN',func:readFlowVideoPreviewInPage,args:[payload.token]})
        .then(async results => {
          const result=results[0]?.result;
          if(result?.dataUrl) {sendResponse({success:true,...result});return;}
          if(!result?.sourceUrl) throw Error('FLOW_VIDEO_PREVIEW_SOURCE_MISSING');
          try {sendResponse({success:true,...await readFlowVideoBytes(result.sourceUrl)});}
          catch(error:any) {throw Error((result.readError||'FLOW_VIDEO_PAGE_READ_FAILED')+'; '+error.message);}
        })
        .catch(error => sendResponse({success:false,error:error.message}));
      return true;
    }
    case 'FLOW_EXPORT_VIDEO': {
      if(!sender.tab?.id||!sender.url?.startsWith('https://flow.google.com/')||!isFlowExportToken(payload?.token)){sendResponse({success:false,error:'FLOW_EXPORT_INVALID_SENDER'});return false;}
      const key=sender.tab.id+':'+payload.token;
      if(!flowExports.has(key)){
        if(flowExports.size>=100){sendResponse({success:false,error:'FLOW_EXPORT_SESSION_LIMIT'});return false;}
        const tabId=sender.tab.id;
        const exportTask=observeFlowExport(tabId,payload.title,async()=>{
          await activateProviderTab(tabId,'flow',payload.projectId);
          const native=chrome.runtime.getManifest().permissions?.includes('debugger');
          const results=await chrome.scripting.executeScript({target:{tabId},world:'MAIN',func:exportFlowVideoInPage,args:[payload.token,!!native]});
          // exportFlowVideoInPage has already opened Download > 1080p and
          // validated that the option is available. The native driver performs
          // its own stricter live DOM/visibility/project checks immediately
          // before clicking it. Do not gate that real click on a serialized
          // readiness flag: Flow can rerender its React menu between the two
          // script injections and make that flag stale or absent.
          const choice=results[0]?.result;
          if(!choice?.requestedResolution)throw Error('FLOW_EXPORT_QUALITY_MISSING');
          if(native)await activateNativeFlowGenerate(tabId,nativeFlowProjectUrl(sender.url!,payload.projectId),payload.token,choice.requestedResolution);
          return choice;
        });
        flowExports.set(key,exportTask);
        void exportTask.catch(()=>flowExports.delete(key));
      }
      flowExports.get(key)!.then(async receipt=>{
        const [read]=await chrome.scripting.executeScript({target:{tabId:sender.tab!.id!},world:'MAIN',func:readFlowExportVideoInPage,args:[receipt.url]});
        if(!read?.result?.dataUrl)throw Error('FLOW_EXPORT_READ_FAILED');
        sendResponse({success:true,receipt:{...receipt,dataUrl:read.result.dataUrl,mimeType:read.result.mimeType}});
      }).catch(error=>sendResponse({success:false,error:error.message}));return true;
    }
    case 'FLOW_ACTIVATE_GENERATE': {
      if(!sender.tab?.id||!sender.url?.startsWith('https://flow.google.com/')){sendResponse({success:false,error:'FLOW_ACTIVATION_INVALID_SENDER'});return false;}
      const useDebugger=!!chrome.runtime.getManifest().permissions?.includes('debugger');
      console.info('[Background Flow] FLOW_ACTIVATE_GENERATE',JSON.stringify({tabId:sender.tab.id,projectId:payload?.projectId,useDebugger}));
      if(useDebugger){
        let targetUrl:string;
        try{targetUrl=nativeFlowProjectUrl(sender.url,payload?.projectId);}catch(error:any){sendResponse({success:false,error:error.message});return false;}
        activateNativeFlowGenerate(sender.tab.id,targetUrl).then(result=>{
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
      (async()=>{
        let file=payload?.file;
        // Hosted Canvas can send an image URL without bytes. Normalize that URL
        // in the extension worker (which has host permissions), then pass the
        // resulting bytes through Flow's normal upload control. /asb/ assets
        // remain read from the authenticated Flow page by FLOW_READ_ASB_IMAGE.
        if(!file?.base64 && typeof file?.url==='string' && !isFlowAsbUrl(file.url)) {
          file=await encodeFlowImage(file);
        }
        const results=await chrome.scripting.executeScript({target:{tabId:sender.tab!.id!},world:'MAIN',func:attachFlowFileInPage,args:[file]});
        // Chrome may report a successful page-world file-input dispatch without
        // forwarding its return value. Preserve the filename generated during
        // normalization so the Flow picker can find the uploaded image.
        sendResponse({success:true,result:results[0]?.result || {name:file.name}});
      })().catch(error=>sendResponse({success:false,error:error?.message||String(error)}));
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
    case 'PIPELINE_SUBMIT_PRODUCT_JOB': {
      let allowed = sender.url?.startsWith(`chrome-extension://${chrome.runtime.id}/`) === true;
      try {
        const senderUrl = new URL(sender.url || '');
        allowed ||= (senderUrl.origin === 'https://ai-workflow-studio-canvas.ngocjbaor-1619.chatgpt.site'
          && ['/canvas', '/canvas.html'].includes(senderUrl.pathname))
          || (senderUrl.origin === 'http://127.0.0.1:5174' && senderUrl.pathname === '/canvas.html');
      } catch { /* Invalid URLs are rejected below. */ }
      if (!allowed) {
        sendResponse({ success: false, errorCode: 'PIPELINE_SENDER_REJECTED' });
        return false;
      }
      if (typeof payload?.source !== 'string' || typeof payload?.sku !== 'string'
        || typeof payload?.batchId !== 'string' || typeof payload?.prompt !== 'string'
        || typeof payload?.provider !== 'string') {
        sendResponse({ success: false, errorCode: 'PIPELINE_INPUT_INVALID' });
        return false;
      }
      submitProductJob(payload)
        .then(result => sendResponse({ success: true, ...result }))
        .catch((err: any) => sendResponse({ success: false, errorCode: err.code || 'PIPELINE_SUBMIT_FAILED', error: err.message }));
      return true;
    }

    case 'PIPELINE_GET_RUN': {
      let allowed = sender.url?.startsWith(`chrome-extension://${chrome.runtime.id}/`) === true;
      try {
        const senderUrl = new URL(sender.url || '');
        allowed ||= (senderUrl.origin === 'https://ai-workflow-studio-canvas.ngocjbaor-1619.chatgpt.site'
          && ['/canvas', '/canvas.html'].includes(senderUrl.pathname))
          || (senderUrl.origin === 'http://127.0.0.1:5174' && senderUrl.pathname === '/canvas.html');
      } catch { /* Invalid URLs are rejected below. */ }
      if (!allowed) {
        sendResponse({ success: false, errorCode: 'PIPELINE_SENDER_REJECTED' });
        return false;
      }
      pipelineRunStore.getById(String(payload?.runId || ''))
        .then(run => sendResponse({ success: true, run }))
        .catch((err: any) => sendResponse({ success: false, errorCode: 'PIPELINE_LOOKUP_FAILED', error: err.message }));
      return true;
    }

    case 'QUEUE_SUBMIT_JOB':
      queueEngine
        .submitJob(payload)
        .then((job) => sendResponse({ success: true, job }))
        .catch((err) => sendResponse({ success: false, error: err.message }));
      return true;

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
      if (bridgeAction === 'FLOW_WEB_POLL') {
        webFlowAdapter.getJobStatus(payload.payload).then(sendResponse).catch((err: any) => sendResponse({ success: false, state: 'needs_reconciliation', errorCode: 'FLOW_BRIDGE_POLL_FAILED', stage: 'bridge', error: err.message }));
        return true;
      }
      if (bridgeAction === 'FLOW_WEB_READ_IMAGE') {
        webFlowAdapter.getImageDataUrl(payload.payload?.url, payload.payload?.tabId)
          .then(dataUrl => sendResponse({ success: true, dataUrl }))
          .catch((err: any) => sendResponse({ success: false, errorCode: 'FLOW_OUTPUT_READ_FAILED', error: err.message }));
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
