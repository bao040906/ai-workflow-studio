import {listExistingVideos,saveExistingVideo} from './existingVideo';
import {makeIdempotencyKey,makeProductKey,normalizeSku} from '../../pipeline/schema';
import { getSettings } from '../../storage/chromeStorage';
import { pipelineRunStore } from '../../pipeline/pipelineRunStore';
import { decideA2Run, addLogoAndFinalize } from '../../pipeline/a2Agent';
import { callCanvas, downloadAndStoreImage, findCanvasTab, syncCanvasProductRuns, type SelectedCatalogProduct } from '../catalog/selectedProductRunner';
import type { A1CanvasProductBranchSnapshot } from '../../workflows/a1ProductWorkflow';
import { fetchInputText, publicUrl, type FileProduct } from './input';

const KEY = 'aiws_file_agent_batch';
type Phase = 'pending' | 'preparing' | 'submitting' | 'running' | 'download_starting' | 'downloading' | 'saved';
const UNCERTAIN_PHASES: Phase[] = ['submitting','running','download_starting','downloading'];
export interface FileAgentItem { product: SelectedCatalogProduct; phase: Phase; filename: string; downloadId?: number; finalPath?: string }
export interface FileAgentBatch {
  queueId?: string;
  blockedJobId?: string;
  id: string; tabId: number; workflowId: string; provider: 'flow'|'muse'; directory: string;
  items: FileAgentItem[]; status: 'running'|'paused'|'stopped'|'error'|'completed'; message: string; updatedAt: number;
}
let busy = false;
let stopRequestedBatchId: string | undefined;
let writeTail: Promise<void> = Promise.resolve();
export const readFileBatch = async (): Promise<FileAgentBatch | undefined> => {
  const batch:FileAgentBatch|undefined=(await chrome.storage.local.get(KEY))[KEY];
  // Recover the exact lock recorded by older versions' duplicate-run errors.
  if(batch&&!batch.blockedJobId)batch.blockedJobId=batch.message?.match(/\((pjob_file_[A-Za-z0-9_-]+)\)/)?.[1];
  return batch;
};

async function closeBatchRuns(batch:FileAgentBatch,confirmed=false) {
  for(const item of batch.items) {
    if(confirmed || ['pending','preparing','saved'].includes(item.phase)) await pipelineRunStore.closeFileAgentRun(item.product.jobId);
  }
  if(confirmed&&batch.blockedJobId){
    const run=await pipelineRunStore.getByJobId(batch.blockedJobId);
    if(run&&batch.items.some(i=>makeProductKey(i.product.source,i.product.sku)===run.productKey))await pipelineRunStore.closeFileAgentRun(run.jobId);
  }
}
async function write(batch: FileAgentBatch) {
  const operation=writeTail.then(async()=>{
    const current=await readFileBatch();
    if (stopRequestedBatchId===batch.id || (current?.id===batch.id && current.status==='stopped')) {
      batch.status='stopped';
      if (current?.id===batch.id && current.status==='stopped') batch.message=current.message;
    }
    batch.updatedAt=Date.now();
    await chrome.storage.local.set({[KEY]:batch});
  });
  writeTail=operation.then(()=>undefined,()=>undefined);
  await operation;
}
async function stopRequested(batchId: string): Promise<boolean> {
  if (stopRequestedBatchId===batchId) return true;
  const current=await readFileBatch();
  return current?.id===batchId && current.status==='stopped';
}
async function stopAtCheckpoint(batch: FileAgentBatch): Promise<boolean> {
  if (!await stopRequested(batch.id)) return false;
  batch.status='stopped';
  const current=await readFileBatch();
  if (current?.id===batch.id) batch.message=current.message;
  await write(batch);
  return true;
}
async function cancelAgentDownload(downloadId: number): Promise<void> {
  try {
    const [download]=await chrome.downloads.search({id:downloadId});
    if (download?.byExtensionId===chrome.runtime.id && download.state==='in_progress') await chrome.downloads.cancel(downloadId);
  } catch { /* The provider job is independent; do not turn a stop request into a new batch error. */ }
}
async function bridge(action: string, payload: Record<string, unknown>) {
  const token = (await getSettings()).aninailBridge?.token?.trim();
  if (!token) throw Error('Nhập và lưu khóa bridge trong Settings extension trước.');
  let response: Response;
  try {
    response = await fetch('http://127.0.0.1:8765/file-agent/'+action, {
      method:'POST', mode:'cors', credentials:'omit', headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'}, body:JSON.stringify(payload), signal:AbortSignal.timeout(190000),
      targetAddressSpace:'loopback',
    } as RequestInit & {targetAddressSpace:'loopback'});
  } catch (error: any) {
    const detail=String(error?.message||error).replace(/[\r\n]/g,' ').slice(0,160);
    throw Error('Không kết nối được local bridge tại http://127.0.0.1:8765/ (' + detail + '). Kiểm tra bridge đang chạy và quyền Loopback network; trên Canvas, hãy chọn thư mục từ Agent 1 trong Settings extension để cấp quyền.');
  }
  const result = await response.json().catch(()=>({}));
  if (!response.ok || !result.success) throw Error(result.errorCode || 'Bridge chưa hỗ trợ Agent file. Cập nhật và khởi động lại bridge.');
  return result.result;
}

async function start(payload: any, tabId?: number) {
  const old = await readFileBatch();
  if (busy) throw Error('Agent đang kết thúc thao tác hiện tại. Chờ trạng thái dừng cập nhật rồi thử lại.');
  if (old && ['running','paused'].includes(old.status)) throw Error('Lô trước vẫn đang chạy hoặc tạm dừng. Hãy dừng lô cũ trước khi tạo lô mới.');
  const uncertainItem=old?.items.find(item=>UNCERTAIN_PHASES.includes(item.phase));
  if ((uncertainItem || old?.blockedJobId) && payload.confirmNoActiveProviderJob!==true) {
    const index=uncertainItem?old!.items.indexOf(uncertainItem)+1:1;
    throw Error(`Lô cũ còn dòng ${index} có thể đã gửi job tới ${old!.provider==='flow'?'Flow':'Muse'}. Kiểm tra trang đó trước khi xác nhận chạy lại.`);
  }
  const products = payload.products as FileProduct[];
  if (!Array.isArray(products) || !products.length || products.length > 30 || !['flow','muse'].includes(payload.provider)) throw Error('Cần 1–30 sản phẩm và lựa chọn Flow/Muse.');
  const directory = (await bridge('check-directory',{directory:payload.directory})).directory;
  const canvasId = tabId || (await findCanvasTab()).id!;
  const template = await callCanvas(canvasId,'validateProductTemplate',{provider:payload.provider});
  if (!template.workflowId) throw Error('Canvas đang dùng bản cũ. Cập nhật web và tải lại Canvas.');
  const id = crypto.randomUUID();
  const items: FileAgentItem[] = products.map((p,index)=>{
    if (!p.title?.trim()) throw Error('Sản phẩm thiếu title.');
    const productUrl = publicUrl(p.productUrl), imageUrl = publicUrl(p.imageUrl);
    const jobId = `pjob_file_${id}_${index+1}`;
    const sku = normalizeSku(p.sku || `FILE-${index+1}`);
    return {phase:'pending',filename:`file-agent_${id}_${index+1}.mp4`,product:{
      catalogItemId:'',source:new URL(productUrl).hostname,sku,title:p.title.trim(),productUrl,imageUrl,
      productKey:productUrl,batchId:id,jobId,idempotencyKey:makeIdempotencyKey(new URL(productUrl).hostname,sku,id),promptVersion:'file-agent-v1',
    }};
  });
  const batch: FileAgentBatch = {id,tabId:canvasId,workflowId:template.workflowId,provider:payload.provider,directory,items,status:'running',message:'Đang chuẩn bị sản phẩm đầu tiên…',updatedAt:Date.now()};
  batch.queueId=(await chrome.storage.local.get('aiws_file_agent_draft')).aiws_file_agent_draft?.queueId;
  if(old)await closeBatchRuns(old,payload.confirmNoActiveProviderJob===true);
  stopRequestedBatchId=undefined;
  await write(batch); await chrome.alarms.create('FILE_AGENT_WATCH',{periodInMinutes:1});
  void tickFileAgent(); return batch;
}

async function dequeue(batch: FileAgentBatch, items: FileAgentItem[]) {
  const key='aiws_file_agent_draft';
  const draft=(await chrome.storage.local.get(key))[key];
  // A reimport is a new queue even when it contains identical product links.
  if (!draft || draft.queueId!==batch.queueId) return;
  const urls=new Set(items.map(item=>item.product.productUrl));
  await chrome.storage.local.set({[key]:{...draft,products:(draft.products||[]).filter((p:FileProduct)=>!urls.has(p.productUrl))}});
}

/** One durable product at a time; accepted/ambiguous provider submissions are never replayed. */
export async function tickFileAgent() {
  if (busy) return;
  busy = true;
  let batch: FileAgentBatch | undefined;
  try {
    batch = await readFileBatch(); if (!batch || batch.status !== 'running') return;
    const item = batch.items.find(i=>i.phase !== 'saved');
    if (!item) {batch.status='completed';batch.message=`Đã lưu ${batch.items.length} video vào ${batch.directory}`;await write(batch);await chrome.alarms.clear('FILE_AGENT_WATCH');return;}
    const index = batch.items.indexOf(item)+1;
    const template = await callCanvas(batch.tabId,'validateProductTemplate',{provider:batch.provider});
    if (template.workflowId !== batch.workflowId) throw Error('Canvas đã đổi project. Mở lại project của lô này rồi bấm Tiếp tục.');
    if (await stopAtCheckpoint(batch)) return;
    const branches = await callCanvas(batch.tabId,'getA1ProductBranches',{}) as A1CanvasProductBranchSnapshot[];
    if (await stopAtCheckpoint(batch)) return;
    let branch = branches.find(b=>b.jobId===item.product.jobId);
    if (branch?.state === 'needs_reconciliation') throw Error(`Sản phẩm ${index} có node lỗi; kiểm tra Canvas trước khi tiếp tục. Agent không tự gửi lại video.`);
    if (item.phase === 'pending' || item.phase === 'preparing') {
      item.phase='preparing';batch.message=`${index}/${batch.items.length} · ${item.product.title}: tải ảnh, chuẩn bị workflow`;await write(batch);
      if (await stopAtCheckpoint(batch)) return;
      const media = await downloadAndStoreImage(item.product);
      if (await stopAtCheckpoint(batch)) return;
      await pipelineRunStore.createOrGet({source:item.product.source,sku:item.product.sku,batchId:batch.id,jobId:item.product.jobId,idempotencyKey:item.product.idempotencyKey,state:'SELECTED',provider:batch.provider,productUrl:item.product.productUrl,imageUrl:item.product.imageUrl,promptVersion:'file-agent-v1'});
      if (await stopAtCheckpoint(batch)) return;
      const result = await callCanvas(batch.tabId,'addProductWorkflow',{
        ...item.product,managedDownload:true,imageHash:media.hash,provider:batch.provider,ratio:'9:16',imageDataUrl:media.dataUrl,imageName:item.product.sku+'.png',
      });
      if (result.branch.executionState!=='ready') item.phase='running';
      if (await stopAtCheckpoint(batch)) return;
      if (result.branch.executionState === 'ready') {
        item.phase='submitting';await write(batch);
        if (await stopRequested(batch.id)) {
          item.phase='preparing';
          await stopAtCheckpoint(batch);
          return;
        }
        const started = await callCanvas(batch.tabId,'startProductBatch',{nodeIds:result.branch.nodeIds});
        if (!started.started) throw Error('Canvas chưa xác nhận Run. Kiểm tra các node trước khi tiếp tục.');
        item.phase='running';await write(batch);
        if (await stopAtCheckpoint(batch)) return;
      }
      item.phase='running'; batch.message=`${index}/${batch.items.length} · ${item.product.title}: đang tạo ảnh/video`;await write(batch);return;
    }
    if (!branch) throw Error('Không tìm thấy nhánh sản phẩm trong project hiện tại. Không tự tạo lại để tránh trùng.');
    if (item.phase === 'submitting') {
      if (branch.state === 'ready') throw Error('Lần Run trước chưa rõ kết quả. Kiểm tra nhánh và chạy trên Canvas, rồi bấm Tiếp tục.');
      item.phase='running';await write(batch);
    }
    if (await stopAtCheckpoint(batch)) return;
    if (branch.state !== 'completed') return;
    if (!branch.videoDraftUrl) throw Error('Node hoàn tất nhưng chưa có URL video để tải.');
    if (await stopAtCheckpoint(batch)) return;
    if (item.phase === 'running' && branch.downloadReceipt?.bytes && branch.downloadReceipt.bytes > 0) {
      const [exported] = await chrome.downloads.search({id:branch.downloadReceipt.downloadId});
      if (exported && exported.filename===branch.downloadReceipt.filename && exported.state==='complete' && exported.bytesReceived===branch.downloadReceipt.bytes && (/^blob:https:\/\/flow\.google\.com\//.test(exported.url) || /^https:\/\/flow\.google\.com\//.test(exported.url))) {
        item.downloadId=exported.id; item.phase='downloading'; await write(batch);
      }
    }
    if (item.phase === 'running' || item.phase === 'download_starting') {
      const matches = await chrome.downloads.search({filenameRegex:item.filename.replaceAll('.','\\.')+'$',limit:5});
      if (await stopAtCheckpoint(batch)) return;
      let download = matches.find(d=>d.byExtensionId===chrome.runtime.id);
      if (!download) {
        // Persist the intent first; recovery searches the unique filename before downloading.
        item.phase='download_starting';await write(batch);
        if (await stopAtCheckpoint(batch)) return;
        if (!/^(https:\/\/|data:video\/mp4;base64,)/.test(branch.videoDraftUrl)) throw Error('Video chưa có link HTTPS hoặc dữ liệu MP4 tải được; mở node video để kiểm tra.');
        const downloadId = await chrome.downloads.download({url:branch.videoDraftUrl,filename:'AI-Workflow-Studio/'+item.filename,conflictAction:'uniquify',saveAs:false});
        item.downloadId=downloadId;item.phase='downloading';await write(batch);
        if (await stopAtCheckpoint(batch)) { await cancelAgentDownload(downloadId); return; }
      } else {item.downloadId=download.id;item.phase='downloading';batch.message=`${index}/${batch.items.length} · Đang tải video`;await write(batch);}
    }
    if (item.phase === 'downloading') {
      const [download] = await chrome.downloads.search({id:item.downloadId!});
      if (await stopAtCheckpoint(batch)) { if (download?.state==='in_progress') await cancelAgentDownload(item.downloadId!); return; }
      if (!download || download.state === 'interrupted') throw Error('Tải video bị gián đoạn. Kiểm tra Chrome Downloads; không tạo lại video.');
      if (download.state !== 'complete') return;
      if (download.bytesReceived <= 0) throw Error('Video tải về rỗng.');
      if (await stopAtCheckpoint(batch)) return;
      const saved = await bridge('save-video',{directory:batch.directory,sourcePath:download.filename,filename:item.filename});
      item.finalPath=saved.finalPath;item.phase='saved';if(batch.items.every(i=>i.phase==='saved')){batch.status='completed';await chrome.alarms.clear('FILE_AGENT_WATCH');}batch.message=`Đã lưu ${index}/${batch.items.length} video · ${saved.finalPath}`;await write(batch);
      await dequeue(batch,[item]);
      await pipelineRunStore.closeFileAgentRun(item.product.jobId);
      await syncCanvasProductRuns(batch.tabId).catch(()=>{});
      // Trigger the next product immediately while the worker is alive; alarm recovers after suspension.
      if (!(await stopRequested(batch.id))) setTimeout(()=>void tickFileAgent(),1000);
    }
  } catch(error: any) {
    if (batch) {batch.status='error';batch.message=String(error.message || error);await write(batch);}
  } finally {busy=false;}
}

async function stopFileAgent(): Promise<{batch:FileAgentBatch}> {
  const batch=await readFileBatch();
  if (!batch) throw Error('Chưa có lô sản phẩm để dừng.');
  if (batch.status==='completed' || batch.status==='stopped') return {batch};
  stopRequestedBatchId=batch.id;
  const activeIndex=batch.items.findIndex(item=>item.phase!=='saved');
  const activeItem=batch.items[activeIndex];
  const uncertain=!!activeItem && UNCERTAIN_PHASES.includes(activeItem.phase);
  batch.status='stopped';
  batch.message=uncertain
    ? `Đã dừng Agent 1. Dòng ${activeIndex+1} có thể đã được gửi tới ${batch.provider==='flow'?'Flow':'Muse'}; job bên đó không bị hủy. Kiểm tra trước khi chạy lại.`
    : 'Đã dừng Agent 1 trước khi gửi job video. Có thể chọn dòng và tạo lô mới.';
  await write(batch);
  await chrome.alarms.clear('FILE_AGENT_WATCH');
  await dequeue(batch,batch.items);
  await closeBatchRuns(batch);
  for (const item of batch.items) if (item.phase==='downloading' && item.downloadId) await cancelAgentDownload(item.downloadId);
  return {batch};
}

export async function agentAction(action: string, payload: any = {}, tabId?: number): Promise<any> {
  if(['A1_AGENT_START','A1_AGENT_RESUME','A1_AGENT_EXISTING_SAVE','A2_AGENT_EDITOR_START'].includes(action)){const lease=(await chrome.storage.local.get('aiws_update_in_progress')).aiws_update_in_progress;if(typeof lease==='number'&&Date.now()-lease<240000)throw Error('Đang cập nhật phiên bản; chờ hoàn tất trước khi chạy Agent.');}
  if(action==='A2_AGENT_EDITOR_FOLDER')return bridge('choose-directory',{});
  if(action==='A2_AGENT_EDITOR_IMAGE')return bridge('edit-image',payload);
  if(action==='A2_AGENT_EDITOR_LIST')return bridge('edit-list',payload);
  if(action==='A2_AGENT_EDITOR_STOP')return bridge('edit-stop',payload);
  if(action==='A2_AGENT_EDITOR_START'){
    const result=await bridge('edit-start',payload);
    await chrome.storage.local.set({aiws_a2_editor_job:{id:result.job.id,directory:result.job.directory}});return result;
  }
  if(action==='A2_AGENT_EDITOR_STATE'){
    const ref=payload.id?payload:(await chrome.storage.local.get('aiws_a2_editor_job')).aiws_a2_editor_job;
    return ref?bridge('edit-state',ref):{job:null};
  }
  if (action==='A1_AGENT_RECONCILE_FILE') return reconcileSavedFile(payload);
  if (action==='A1_AGENT_EXISTING_LIST') return listExistingVideos();
  if (action==='A1_AGENT_EXISTING_SAVE') return saveExistingVideo(payload,bridge);
  if (action==='A1_AGENT_FETCH') return {text:await fetchInputText(payload.url)};
  if (action==='A1_AGENT_FOLDER') return bridge('choose-directory',{});
  if (action==='A1_AGENT_STATE') return {batch:await readFileBatch(),draft:(await chrome.storage.local.get('aiws_file_agent_draft')).aiws_file_agent_draft};
  if (action==='A1_AGENT_DRAFT') {const draft={...payload,queueId:crypto.randomUUID()};await chrome.storage.local.set({aiws_file_agent_draft:draft});return {draft};}
  if (action==='A1_AGENT_START') return {batch:await start(payload,tabId)};
  if (action==='A1_AGENT_RESET') {
    if (busy) throw Error('Agent đang kết thúc thao tác. Chờ một chút rồi thử lại.');
    busy=true;
    try {
    await writeTail;
    const batch=await readFileBatch();
    if (!batch) return {batch:undefined};
    if (batch.id!==payload.batchId) throw Error('Lô đã thay đổi. Tải lại trạng thái trước khi kết thúc hàng đợi.');
    if (batch.status==='running') throw Error('Dừng Agent trước khi kết thúc hàng đợi.');
    if ((batch.blockedJobId || batch.items.some(item=>UNCERTAIN_PHASES.includes(item.phase))) && payload.confirmNoActiveProviderJob!==true) throw Error('Kiểm tra job Flow/Muse cũ và xác nhận trước khi tạo hàng đợi mới.');
    await closeBatchRuns(batch,payload.confirmNoActiveProviderJob===true);
    await chrome.storage.local.set({['aiws_file_agent_history_'+batch.id]:{...batch,archivedAt:Date.now()}});
    await chrome.alarms.clear('FILE_AGENT_WATCH');
    await chrome.storage.local.remove(KEY);
    stopRequestedBatchId=undefined;
    return {batch:undefined};
    } finally {busy=false;}
  }
  if (action==='A1_AGENT_STOP') return stopFileAgent();
  if (action==='A1_AGENT_RESUME' || action==='A1_AGENT_PAUSE') {
    const batch=await readFileBatch();if(!batch)throw Error('Chưa có lô sản phẩm.');
    if (batch.status==='stopped' && action==='A1_AGENT_RESUME') throw Error('Lô đã dừng. Kiểm tra Flow/Muse trước khi tạo lô mới.');
    if (busy) throw Error('Agent đang hoàn tất thao tác hiện tại; thử lại sau.');
    batch.status=action==='A1_AGENT_RESUME'?'running':'paused';await write(batch);
    if(batch.status==='running'){await chrome.alarms.create('FILE_AGENT_WATCH',{periodInMinutes:1});void tickFileAgent();}
    return {batch};
  }
  const token=(await getSettings()).aninailBridge?.token || '';
  if(action==='A2_AGENT_LIST') {await syncCanvasProductRuns(tabId);return {runs:await pipelineRunStore.list({limit:100})};}
  if(action==='A2_AGENT_DECIDE') return {run:await decideA2Run(token,payload.runId,payload.decision)};
  if(action==='A2_AGENT_FINALIZE') return {run:await addLogoAndFinalize(token,payload.runId)};
  throw Error('AGENT_ACTION_INVALID');
}

export async function restoreFileAgentWatch() {
  const batch=await readFileBatch();
  if(batch?.status==='running'){await chrome.alarms.create('FILE_AGENT_WATCH',{periodInMinutes:1});await tickFileAgent();}
}

/** Explicit user attribution for an existing verified MP4; never submits to Canvas/Flow. */
async function reconcileSavedFile(payload:any){
 if(busy)throw Error('Agent đang hoàn tất thao tác; chờ rồi đối soát.');
 const batch=await readFileBatch();
 if(!batch||batch.id!==payload.batchId||batch.items.length!==1||payload.confirmMatch!==true)throw Error('RECONCILE_BATCH_CONFIRMATION_REQUIRED');
 const item=batch.items[0];
 if(item.product.jobId!==payload.jobId)throw Error('RECONCILE_JOB_MISMATCH');
 if(batch.status==='completed'&&item.phase==='saved')return {batch};
 const sourcePath=String(payload.sourcePath||'');
 const base=batch.directory.replace(/[\\/]+$/,'');
 const filename=sourcePath.split(/[\\/]/).pop()||'';
 if(sourcePath!==base+'\\'+filename||!/^file-agent_existing_[a-f0-9]{32}\.mp4$/.test(filename))throw Error('RECONCILE_FILE_OUTSIDE_BATCH_DIRECTORY');
 const downloads=await chrome.downloads.search({filenameRegex:filename.replaceAll('.','\\.')+'$',limit:10});
 const download=downloads.find(d=>d.state==='complete'&&d.bytesReceived>0&&(d.url.startsWith('blob:https://flow.google.com/')||d.url.startsWith('https://flow.google.com/')));
 if(!download)throw Error('RECONCILE_DOWNLOAD_RECEIPT_MISSING');
 busy=true;
 try{
  const saved=await bridge('save-video',{directory:batch.directory,sourcePath,filename:item.filename});
  if(saved.bytes!==download.bytesReceived)throw Error('RECONCILE_FILE_SIZE_MISMATCH');
  const current=await readFileBatch();
  if(!current||current.id!==batch.id||current.updatedAt!==batch.updatedAt)throw Error('RECONCILE_BATCH_CHANGED');
  item.finalPath=saved.finalPath;item.downloadId=download.id;item.phase='saved';
  (item as any).reconciliation={kind:'user-confirmed-existing-file',sourceFilename:filename,bytes:saved.bytes,at:Date.now()};
  stopRequestedBatchId=undefined;batch.status='completed';batch.message='Hoàn tất · 1/1 video đã lưu · '+saved.finalPath;
  await write(batch);await dequeue(batch,[item]);await pipelineRunStore.closeFileAgentRun(item.product.jobId);await chrome.alarms.clear('FILE_AGENT_WATCH');return {batch};
 }finally{busy=false;}
}
