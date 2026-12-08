import { FlowV2Driver } from '../providers/flow/flowV2Driver';
import {flowPromptMatches} from '../providers/flow/promptReadback';
/**
 * Content Script for Web Sessions (Google Flow, ChatGPT, Grok, Gemini, Muse)
 * Enhanced with pre-submit snapshotting, precise selector targeting, and error detection.
 */

const currentHostname = typeof window !== 'undefined' ? window.location?.hostname || '' : 'localhost';
console.log('[AI Workflow Studio] Content script initialized on:', currentHostname);

function isMuseSendControlDisabled(control: HTMLElement): boolean {
  const button = control as HTMLButtonElement;
  return button.disabled === true || control.getAttribute('aria-disabled') === 'true' ||
    control.getAttribute('data-disabled') === 'true' || control.getAttribute('data-state') === 'disabled';
}

function isMuseSendControlVisible(control: HTMLElement): boolean {
  if (!control.isConnected || control.hidden || control.getAttribute('aria-hidden') === 'true') return false;
  const style = window.getComputedStyle(control);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
  const pageRect = document.documentElement.getBoundingClientRect();
  const hasLayout = pageRect.width > 0 && pageRect.height > 0;
  const rect = control.getBoundingClientRect();
  return !hasLayout || (rect.width > 0 && rect.height > 0);
}

function findMuseSendControl(editor: HTMLElement): HTMLElement | null {
  const roots: HTMLElement[] = [];
  for (let parent = editor.parentElement, depth = 0; parent && depth < 10; parent = parent.parentElement, depth++) {
    roots.push(parent);
    if (parent.matches('form, [data-testid*="composer" i], [data-testid*="prompt-input" i]')) break;
  }
  const controlsIn = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLElement>('button, [role="button"], input[type="submit"]'))
    .filter(isMuseSendControlVisible);
  const labelOf = (control: HTMLElement) => [
    control.getAttribute('aria-label'), control.getAttribute('title'), control.getAttribute('data-testid'),
    control.getAttribute('data-icon'), control.innerText, control.querySelector('svg')?.getAttribute('aria-label'),
  ].filter(Boolean).join(' ').toLowerCase();
  const seen = new Set<HTMLElement>();
  const nearControls = roots.flatMap(controlsIn).filter(control => !seen.has(control) && !!seen.add(control));
  const hinted = nearControls.filter(control => /send|submit|gửi|gởi/i.test(labelOf(control)));
  const readyHinted = hinted.find(control => !isMuseSendControlDisabled(control));
  if (readyHinted) return readyHinted;
  if (hinted.length) return hinted[0];

  const submit = nearControls.filter(control => control instanceof HTMLButtonElement && control.type === 'submit');
  const readySubmit = submit.find(control => !isMuseSendControlDisabled(control));
  if (readySubmit) return readySubmit;
  if (submit.length) return submit[0];

  // New Muse layouts use an unlabeled icon-only button. In the composer footer,
  // the send action is the rightmost enabled control (after attach/microphone).
  for (const root of roots) {
    const controls = controlsIn(root);
    if (controls.length >= 2) {
      return controls.sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right)[0];
    }
  }
  return null;
}

async function waitForMuseSendControl(editor: HTMLElement, timeoutMs = 15_000): Promise<HTMLElement> {
  const deadline = Date.now() + timeoutMs;
  let sawControl = false;
  while (true) {
    const control = findMuseSendControl(editor);
    if (control) {
      sawControl = true;
      if (!isMuseSendControlDisabled(control)) return control;
    }
    if (Date.now() >= deadline) {
      throw Error(sawControl ? 'MUSE_SEND_BUTTON_DISABLED_TIMEOUT' : 'MUSE_SEND_BUTTON_NOT_FOUND');
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
}

export class GoogleFlowDOMDriver {
  static getProjectId(): string | null {
    if (typeof window === 'undefined') return null;
    const match = (window.location?.pathname || '').match(/\/project\/([a-zA-Z0-9_-]+)/);
    return match ? match[1] : null;
  }

  static findEditor(): HTMLElement | null {
    if (typeof document === 'undefined') return null;
    const slate = document.querySelector<HTMLElement>('flow-base-prompt-box [contenteditable="true"][role="textbox"],div[contenteditable="true"][data-slate-editor="true"]');
    if (slate) return slate;

    const textarea = document.querySelector<HTMLTextAreaElement>('textarea[aria-label*="prompt" i], textarea[placeholder*="prompt" i]');
    if (textarea) return textarea;

    return null;
  }

  /**
   * Narrow generate button selector:
   * Strictly targets prompt submit controls without matching generic "tạo dự án" buttons.
   */
  static findSubmitButton(): HTMLElement | null {
    if (typeof document === 'undefined') return null;
    // Flow has changed the submit button's CSS class across UI releases. Keep
    // the lookup scoped to its prompt component and prefer the semantic form
    // control, so a ready arrow button is not missed just because its class
    // changed.
    const composer=document.querySelector<HTMLElement>('flow-base-prompt-box');
    const liveCandidates=composer?Array.from(composer.querySelectorAll<HTMLButtonElement>('button')):[];
    const isGenerate=(button:HTMLButtonElement)=>button.classList.contains('generate-icon-button')||[button.getAttribute('aria-label'),button.title,button.innerText].some(value=>/^(generate|generate video|create|create video|tạo|tạo video|bắt đầu tạo)$/i.test((value||'').trim()));
    const hasLayout=document.documentElement.getClientRects().length>0;
    const candidates=[...liveCandidates.filter(isGenerate),...liveCandidates.filter(button=>button.type==='submit'&&!isGenerate(button))];
    const rendered=candidates.filter(button=>!button.hidden&&button.getAttribute('aria-hidden')!=='true'&&(button.getClientRects().length>0||!hasLayout));
    const ready=rendered.find(button=>!button.disabled&&button.getAttribute('aria-disabled')!=='true');
    const live = ready||rendered[0];
    if (live) return live;
    // 1. Explicit data-testid or class
    const explicit = document.querySelector<HTMLElement>('button[data-testid="generate-button"], button.df-submit-btn, button[data-testid*="prompt-submit"]');
    if (explicit) return explicit;

    // 2. Button strictly inside or adjacent to prompt bar container
    const promptContainer = document.querySelector('[data-slate-editor="true"]')?.closest('form, div[class*="prompt"], div[class*="editor"]');
    if (promptContainer) {
      const btn = promptContainer.querySelector<HTMLButtonElement>('button[type="submit"], button[aria-label*="Generate" i], button[aria-label*="Create" i]');
      if (btn) return btn;
    }

    // 3. Fallback: Search buttons with exact aria-label "Generate" or "Generate video"
    const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('button'));
    for (const b of buttons) {
      const label = (b.getAttribute('aria-label') || '').trim().toLowerCase();
      if (label === 'generate' || label === 'generate video' || label === 'tạo video') {
        return b;
      }
    }

    return null;
  }

  static async submitAndConfirm(button:HTMLButtonElement,tracker:FlowLiveRequest,activate?:()=>Promise<void>):Promise<void>{
    if(!button.isConnected||button.disabled)throw Error('FLOW_GENERATE_NOT_READY');
    // Use the native form submit path when available (Angular listens to ngSubmit).
    // Attempt exactly once; uncertain submissions must never be auto-retried.
    if(activate)await activate();
    else if(button.form&&button.type==='submit')button.form.requestSubmit(button);
    else button.click();
    try{await FlowV2Driver.wait(()=>{
      const newTiles=Array.from(document.querySelectorAll<HTMLElement>('flow-grid-tile-container')).filter(tile=>!tracker.baselineTiles.has(tile));
      const matches=newTiles.filter(tile=>flowPromptMatches(tile.textContent?.replace(/^play_circle/,'')||'',tracker.prompt));
      // Generation tiles may also contain progress and action labels around the prompt.
      if(matches.length===1){tracker.tile=matches[0];tracker.submissionAck='new_tile';return true;}
      if(matches.length>1)return false;
      const fullPrompt=tracker.prompt.replace(/\s+/g,' ').trim();
      const embedded=fullPrompt?newTiles.filter(tile=>(tile.textContent||'').replace(/\s+/g,' ').includes(fullPrompt)):[];
      if(embedded.length===1){tracker.tile=embedded[0];tracker.submissionAck='new_tile';return true;}
      // Some Flow releases omit the full prompt from the new tile's accessible
      // text. Since this driver permits only one active submit per project, a
      // single newly-created tile with media/progress is a sufficient ack.
      const observable=newTiles.filter(tile=>tile.querySelector('flow-image-tile,flow-video-tile,video,img,[role=progressbar]')||/generating|đang tạo|creating/i.test(tile.textContent||''));
      if(observable.length===1){tracker.tile=observable[0];tracker.submissionAck='new_tile';return true;}
      // Flow may disable the submit control as soon as its backend accepts the
      // request, before inserting a result tile. This is a submission ack only;
      // the poller still has to observe a new result before completion.
      const currentButton=GoogleFlowDOMDriver.findSubmitButton() as HTMLButtonElement|null;
      if(currentButton&&(currentButton.disabled||currentButton.getAttribute('aria-disabled')==='true')){tracker.submissionAck='generate_disabled';return true;}
      return false;
    },'submission acknowledgement (no automatic retry)',20000);}catch(error:any){
      // A successful trusted click is one-shot. Flow can accept the job before
      // its project grid exposes a new tile, so keep the execution handle alive
      // and let POLL_FLOW_RESULT reconcile it instead of marking the node failed.
      // Never retry here: an acknowledgement timeout does not mean no job was sent.
      if(!/^FLOW_TIMEOUT: submission acknowledgement/.test(error?.message||''))throw error;
      tracker.submissionAck='unconfirmed';
      console.warn('[AI Workflow Studio] Generate click dispatched; waiting for Flow result polling',JSON.stringify({error:error.message}));
    }
  }

  static async clearAndInsertPrompt(editor: HTMLElement, text: string): Promise<boolean> {
    if(!editor.isConnected)return false;
    editor.focus();
    if (editor instanceof HTMLTextAreaElement || editor instanceof HTMLInputElement) {
      editor.value = text;
      editor.dispatchEvent(new Event('input', { bubbles: true }));
      editor.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }

    if (editor.isContentEditable || editor.getAttribute('contenteditable')==='true') {
      const selection=window.getSelection();if(!selection)return false;
      const range=document.createRange();range.selectNodeContents(editor);
      selection.removeAllRanges();selection.addRange(range);
      if(!document.execCommand('insertText', false, text))return false;
      editor.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }

    return false;
  }

  static editorText(editor: HTMLElement): string {
    return editor instanceof HTMLInputElement || editor instanceof HTMLTextAreaElement
      ? editor.value
      : editor.innerText;
  }

  /** Verify prompt readback and repair a missing/partial prompt once. */
  static async ensurePrompt(prompt: string): Promise<{ repaired: boolean }> {
    const matches = () => {
      const live = GoogleFlowDOMDriver.findEditor();
      return !!live && flowPromptMatches(GoogleFlowDOMDriver.editorText(live), prompt);
    };
    if (matches()) return { repaired: false };
    let lastError = 'prompt readback did not match';
    for (let attempt = 0; attempt < 2; attempt++) {
      const editor = await FlowV2Driver.wait(() => GoogleFlowDOMDriver.findEditor(), 'current prompt editor');
      if (!await GoogleFlowDOMDriver.clearAndInsertPrompt(editor, prompt)) {
        lastError = 'prompt editor rejected replacement';
        continue;
      }
      try {
        await FlowV2Driver.wait(matches, attempt === 0 ? 'prompt readback' : 'prompt readback after repair', 5000);
        return { repaired: true };
      } catch (error: any) {
        lastError = error?.message || String(error);
      }
    }
    throw Error(`FLOW_PROMPT_REPAIR_FAILED: the full prompt is still missing or incomplete after one repair attempt (${lastError}).`);
  }

  static applySettings(settings: {ratio?:string;duration?:string;model?:string}) {
    if (typeof document === 'undefined') throw new Error('DOM_UNAVAILABLE');
    for (const key of ['ratio','duration'] as const) {
      const value = settings[key]; if (!value) continue;
      const selected = Array.from(document.querySelectorAll<HTMLElement>('[data-' + key + ']')).some(el =>
        el.dataset[key] === value && (el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-pressed') === 'true'));
      if (!selected) throw new Error('CAPABILITY_UNAVAILABLE: cannot verify selected ' + key + ' from DOM');
    }
  }

  static verifyModelApplied(model?: string): boolean {
    if (!model || typeof document === 'undefined') return false;
    return Array.from(document.querySelectorAll<HTMLElement>('[data-model]')).some(el =>
      el.dataset.model === model && (el.getAttribute('aria-selected') === 'true' || el.getAttribute('aria-pressed') === 'true'));
  }

  /**
   * Take snapshot of all media elements before submit
   */
  static snapshotMedia(): Set<string> {
    const urls = new Set<string>();
    if (typeof document === 'undefined') return urls;
    for (const el of document.querySelectorAll<HTMLMediaElement | HTMLImageElement>('video, img')) {
      const src = el.getAttribute('src') || el.src;
      if (src && !src.startsWith('blob:') && src.length > 5) {
        urls.add(src);
      }
    }
    return urls;
  }

  /**
   * Check for error alerts or policy blocks on Flow page
   */
  static checkPageErrors(): string | null {
    if (typeof document === 'undefined') return null;
    const errorEl = document.querySelector<HTMLElement>('[role="alert"], .error-toast, [data-testid="error-message"], div[class*="error-banner"]');
    if (errorEl && errorEl.textContent) {
      const txt = errorEl.textContent.trim();
      if (txt.length > 0 && !txt.toLowerCase().includes('dismiss')) {
        return txt;
      }
    }
    return null;
  }

  static findNewGenerationTile(tracker:FlowLiveRequest):HTMLElement|null {
    if(tracker.tile?.isConnected)return tracker.tile;
    const newTiles=Array.from(document.querySelectorAll<HTMLElement>('flow-grid-tile-container')).filter(tile=>!tracker.baselineTiles.has(tile));
    const normalize=(value:string)=>value.replace(/^play_circle/,'').trim().toLowerCase().replace(/\s+/g,' ').replace(/[.…]+$/,'');
    const prompt=normalize(tracker.prompt);
    const promptMatches=prompt?newTiles.filter(tile=>normalize(tile.textContent||'').includes(prompt)):[];
    if(promptMatches.length===1)return promptMatches[0];
    if(promptMatches.length>1)return null;
    const observable=newTiles.filter(tile=>tile.querySelector('flow-image-tile,flow-video-tile,video,img,[role=progressbar]')||/generating|đang tạo|creating/i.test(tile.textContent||''));
    if(observable.length===1)return observable[0];
    // Flow may reuse a project-grid element for a just-created result. Correlate
    // by a newly observed media URL as well as element identity; the pre-submit
    // media snapshot is taken after every reference upload is attached.
    const mediaFor=(tile:HTMLElement)=>tracker.mediaType==='Video'
      ?Array.from(tile.querySelectorAll<HTMLImageElement|HTMLVideoElement>('flow-video-tile img.thumbnail,flow-video-tile video'))
      :Array.from(tile.querySelectorAll<HTMLImageElement>('flow-image-tile img'));
    const changed=Array.from(document.querySelectorAll<HTMLElement>('flow-grid-tile-container')).filter(tile=>
      mediaFor(tile).some(media=>{const src=media instanceof HTMLVideoElement?media.currentSrc||media.src:media.src;return !!src&&!tracker.baselineMedia?.has(src);})
    );
    return changed.length===1?changed[0]:null;
  }

  /**
   * Find only media that appeared AFTER the pre-submit snapshot in generation areas
   */
  static findNewMediaOutput(beforeSnapshot: Set<string>, prompt = "", kind = "Image", tracker?: FlowLiveRequest): { url: string; mimeType: string } | null {
    if (typeof document === 'undefined') return null;

    let tile=tracker?.tile;
    if(!tile&&tracker){tile=this.findNewGenerationTile(tracker)||undefined;if(tile)tracker.tile=tile;}
    if(!tile){
      const normalize=(v:string)=>v.trim().toLowerCase().replace(/\s+/g,' ').replace(/[.…]+$/,'');
      const candidates=Array.from(document.querySelectorAll<HTMLElement>('flow-grid-tile-container'));
      const matching=candidates.filter(candidate=>!tracker?.baselineTiles.has(candidate)&&normalize(candidate.textContent || '').includes(normalize(prompt))&&prompt.trim().length>0);
      if(matching.length!==1)return null;
      tile=matching[0];if(tracker)tracker.tile=tile;
    }
    if(!tile.isConnected)return null;
    {
      const media=kind==='Video'?Array.from(tile.querySelectorAll<HTMLVideoElement>('video')):Array.from(tile.querySelectorAll<HTMLImageElement>('flow-image-tile img'));
      for(const element of media){
        const src=element instanceof HTMLVideoElement?element.currentSrc||element.src:element.src;
        if(src&&!src.startsWith('blob:')&&!beforeSnapshot.has(src))return {url:src,mimeType:kind==='Video'?'video/mp4':'image/png'};
      }
    }
    return null;
  }
}

// Memory of active in-flight pre-submit snapshots keyed by resultIdentifier
const preSubmitSnapshots = new Map<string, Set<string>>();
export interface FlowLiveRequest {prompt:string;mediaType:string;createdAt?:number;baselineTiles:Set<Element>;baselineMedia?:Set<string>;tile?:HTMLElement;submissionRetryCount?:number;expectedReferenceCount?:number;expectedFrames?:{first:boolean;last:boolean};inputsVerifiedAtSubmit?:boolean;repairedPrompt?:boolean;repairedAttachmentCount?:number;refMedia?:any[];frames?:any;submissionAck?:'new_tile'|'generate_disabled'|'unconfirmed';}
const requests = new Map<string,FlowLiveRequest>();
const completedResults = new Map<string,any>();
const pendingVideoExports=new Map<string,Promise<any>>();

let activeMuseTask: { tabId: number; jobId: string; itemId: string; resultIdentifier: string; startTime: number } | null = null;
// Concurrency lock: strictly 1 Flow task running per project/tab
interface ActiveFlowTask {
  tabId: number;
  projectId: string;
  jobId: string;
  itemId: string;
  resultIdentifier: string;
  startTime: number;
}
let activeFlowTask: ActiveFlowTask | null = null;

export function handleContentMessage(message: any, sender: any, sendResponse: (res: any) => void): boolean {
  const { action, payload } = message || {};

  switch (action) {
    case 'CHECK_STATUS': {
      const hostname = typeof window !== 'undefined' ? window.location?.hostname || '' : 'localhost';
      const href = typeof window !== 'undefined' ? window.location?.href || '' : '';
      const hasSession = typeof document !== 'undefined' ? document.cookie?.length > 0 : false;
      sendResponse({
        ready: true,
        hostname,
        url: href,
        hasSession,
        editorPresent:!!GoogleFlowDOMDriver.findEditor(),
        projectId: GoogleFlowDOMDriver.getProjectId(),
        hasActiveTask: activeFlowTask !== null,
        executionHandle: activeFlowTask || undefined,
      });
      break;
    }

    case 'SUBMIT_FLOW_PROMPT': {
      const hostname = typeof window !== 'undefined' ? window.location?.hostname || '' : 'flow.google.com';
      if (!hostname.includes('flow.google.com')) {
        sendResponse({ success: false, error: 'NOT_FLOW_PAGE' });
        return true;
      }

      const currentProjectId = GoogleFlowDOMDriver.getProjectId() || 'default_project';

      // A previous project can no longer be polled in this tab. Its caller receives
      // FLOW_PROJECT_CHANGED and must reconcile it before retrying that item.
      if (activeFlowTask?.projectId !== currentProjectId) activeFlowTask = null;
      if (activeFlowTask && completedResults.has(activeFlowTask.resultIdentifier)) activeFlowTask = null;

      // If a previous task is still marked active in this project, probe the live DOM
      // to see if it already finished or failed before blocking the new submission.
      if (activeFlowTask) {
        const prevSnap = preSubmitSnapshots.get(activeFlowTask.resultIdentifier);
        const prevTracked = requests.get(activeFlowTask.resultIdentifier);
        if (prevSnap && prevTracked) {
          if (!prevTracked.tile) prevTracked.tile = GoogleFlowDOMDriver.findNewGenerationTile(prevTracked) || undefined;
          const prevMedia = GoogleFlowDOMDriver.findNewMediaOutput(prevSnap, prevTracked.prompt, prevTracked.mediaType, prevTracked);
          if (prevMedia) {
            completedResults.set(activeFlowTask.resultIdentifier, {
              success: true,
              state: 'completed',
              outputs: [{ id: `flow_${Date.now()}`, url: prevMedia.url, mimeType: prevMedia.mimeType }],
              handle: activeFlowTask,
            });
            preSubmitSnapshots.delete(activeFlowTask.resultIdentifier);
            activeFlowTask = null;
          } else if (prevTracked.tile && /Không thành công|Couldn't generate|Generation failed/i.test(prevTracked.tile.textContent || '')) {
            activeFlowTask = null;
          }
        }
      }

      // Block even a repeated submit of the same item: Flow may have accepted it already.
      if (activeFlowTask) {
        sendResponse({
          success: false,
          state: 'needs_reconciliation',
          errorCode: 'FLOW_PROJECT_BUSY',
          error: `Flow task ${activeFlowTask.jobId}/${activeFlowTask.itemId} is still being tracked in this project. Poll/reconcile that task before submitting another.`,
          userActionPrompt: 'Wait for the active Flow result, or reconcile the interrupted task before running again.',
          executionHandle: activeFlowTask,
        });
        return true;
      }

      // 2. Parameter verification before submit
      // Batch quantity
      if (payload.quantity && payload.quantity > 1) {
        sendResponse({
          success: false,
          state: 'failed',
          errorCode: 'CAPABILITY_UNAVAILABLE',
          error: 'Batch quantity > 1 per submit is unavailable on Google Flow web. Use queue batching instead.',
        });
        return true;
      }

      const editor = GoogleFlowDOMDriver.findEditor();
      if (!editor) {
        sendResponse({
          success: false,
          state: 'needs_user_action',
          error: 'FLOW_EDITOR_NOT_FOUND',
          userActionPrompt: 'Could not find Flow prompt input. Please make sure Google Flow project is open.',
        });
        return true;
      }

      // Check pre-existing page errors
      const pageErr = GoogleFlowDOMDriver.checkPageErrors();
      if (pageErr) {
        sendResponse({
          success: false,
          state: 'needs_user_action',
          error: pageErr,
          userActionPrompt: `Google Flow Error: ${pageErr}`,
        });
        return true;
      }

      if(currentProjectId === 'default_project') {sendResponse({success:false,state:'needs_user_action',error:'FLOW_PROJECT_REQUIRED'});return true;}
      const resultIdentifier = String(payload.resultIdentifier || ('snap_' + payload.jobId + '_' + payload.itemId + '_' + Date.now()));
      const handle = {tabId:payload.tabId,projectId:currentProjectId,jobId:payload.jobId,itemId:payload.itemId,resultIdentifier};
      activeFlowTask = {...handle,startTime:Date.now()};
      (async()=>{
        let submitted=false;
        let draftInputsVerified=false;
        try {
          const uploadCache=new Map<string,unknown>();
          const uploadOnce=async(file:any)=>{
            const cacheKey=String(file.id||file.url||file.name||'');
            if(cacheKey&&uploadCache.has(cacheKey))return uploadCache.get(cacheKey);
            let uploadFile=file;
            if(!file.base64 && file.url?.startsWith('https://flow.google.com/asb/')){
              const read=await chrome.runtime.sendMessage({action:'FLOW_READ_ASB_IMAGE',payload:{url:file.url}});
              if(!read?.success || !read.result?.base64)throw Error(read?.error || 'FLOW_REFERENCE_ASB_UNAVAILABLE');
              const mimeType=read.result.mimeType as string;
              const extension=mimeType==='image/jpeg'?'jpg':mimeType==='image/webp'?'webp':'png';
              uploadFile={...file,base64:read.result.base64,mimeType,name:`ai-studio-${String(file.id).replace(/[^a-z0-9_-]/gi,'_')}-${Date.now()}.${extension}`};
            }
            const response=await chrome.runtime.sendMessage({action:'FLOW_ATTACH_FILE',payload:{file:uploadFile}});
            if(!response?.success)throw Error(response?.error || 'FLOW_UPLOAD_FAILED');
            if(cacheKey)uploadCache.set(cacheKey,response.result);
            return response.result;
          };
          const attached=await FlowV2Driver.prepare(payload,uploadOnce);
          if(GoogleFlowDOMDriver.getProjectId()!==currentProjectId)throw Error('FLOW_PROJECT_CHANGED');
          let promptRepaired=(await GoogleFlowDOMDriver.ensurePrompt(payload.prompt)).repaired;
          const button=await FlowV2Driver.wait(()=>{
            const b=GoogleFlowDOMDriver.findSubmitButton() as HTMLButtonElement | null;
            return b&&!b.disabled&&b.getAttribute('aria-disabled')!=='true'&&b;
          },'generate enabled');
          // Reconcile once more immediately before submission. This catches a
          // chip/prompt lost while Flow rerendered its composer during setup.
          const lateAttachments=await FlowV2Driver.attachInputs(payload,uploadOnce);
          attached.push(...lateAttachments);
          promptRepaired=(await GoogleFlowDOMDriver.ensurePrompt(payload.prompt)).repaired||promptRepaired;
          FlowV2Driver.assertFramesReady(payload);
          FlowV2Driver.assertReferencesReady(payload);
          FlowV2Driver.assertAttachedReceipts(payload,attached);
          const finalEditor=GoogleFlowDOMDriver.findEditor();
          if(!finalEditor||!flowPromptMatches(GoogleFlowDOMDriver.editorText(finalEditor),payload.prompt))throw Error('FLOW_DRAFT_VERIFICATION_FAILED: prompt readback no longer matches after attachment verification.');
          draftInputsVerified=true;
          // Baseline AFTER all reference repair/upload so imported references can never be outputs.
          preSubmitSnapshots.set(resultIdentifier,GoogleFlowDOMDriver.snapshotMedia());
          const tracked:FlowLiveRequest={prompt:payload.prompt,mediaType:payload.mediaType,createdAt:Date.now(),baselineTiles:new Set(document.querySelectorAll('flow-grid-tile-container')),baselineMedia:new Set(preSubmitSnapshots.get(resultIdentifier)),expectedReferenceCount:payload.frames?0:(payload.refMedia||[]).length,expectedFrames:{first:!!payload.frames?.firstFrame,last:!!payload.frames?.lastFrame},inputsVerifiedAtSubmit:false,refMedia:payload.refMedia||[],frames:payload.frames};
          requests.set(resultIdentifier,tracked);
          tracked.inputsVerifiedAtSubmit=true;
          tracked.repairedPrompt=promptRepaired;
          tracked.repairedAttachmentCount=attached.length;
          if(payload.options?.prepareOnly) {
            activeFlowTask=null;
            sendResponse({success:true,state:'needs_user_action',errorCode:'FLOW_PREPARED_NOT_SUBMITTED',userActionPrompt:'Inputs verified in Flow. Generation was not submitted.',attached,executionHandle:handle});return;
          }
          const verifiedButton=await FlowV2Driver.wait(()=>{
            const b=GoogleFlowDOMDriver.findSubmitButton() as HTMLButtonElement | null;
            return b&&!b.disabled&&b.getAttribute('aria-disabled')!=='true'&&b;
          },'generate enabled after input verification');
          await GoogleFlowDOMDriver.submitAndConfirm(verifiedButton,tracked,async()=>{
            const reply=await chrome.runtime.sendMessage({action:'FLOW_ACTIVATE_GENERATE',payload:{projectId:currentProjectId}});
            console.info('[AI Workflow Studio] Generate activation response',JSON.stringify({success:reply?.success,error:reply?.error,resultIdentifier}));
            if(!reply?.success)throw Error(reply?.error||'FLOW_ACTIVATION_FAILED');
            submitted=true;
          });
          // A test double or an older injected driver may return after dispatch
          // without a DOM acknowledgement. Keep that uncertainty explicit so
          // the poller can repair only when the draft is demonstrably unconsumed.
          tracked.submissionAck ||= 'unconfirmed';
          console.info('[AI Workflow Studio] New generation tile acknowledged',resultIdentifier);
          sendResponse({success:true,state:'running',executionHandle:handle,attached});
        }catch(error:any){
          const rawMsg=String(error?.message||error||'');
          const extracted=rawMsg.match(/\b([A-Z][A-Z0-9_]{3,})\b/)?.[1];
          const errorCode=submitted?'FLOW_SUBMISSION_UNCERTAIN':(draftInputsVerified?'FLOW_GENERATE_STUCK_AFTER_INPUTS_VERIFIED':(extracted||'FLOW_PREPARATION_FAILED'));
          const contextTag=`[job=${payload.jobId} item=${payload.itemId}${payload.options?.nodeId?` node=${payload.options.nodeId}`:''}]`;
          const msg=rawMsg.includes(payload.itemId)?rawMsg:`${rawMsg} ${contextTag}`;
          console.warn('[AI Workflow Studio] Flow submission stopped',JSON.stringify({submitted,errorCode,error:rawMsg,jobId:payload.jobId,itemId:payload.itemId,nodeId:payload.options?.nodeId,resultIdentifier}));
          if(!submitted){activeFlowTask=null;preSubmitSnapshots.delete(resultIdentifier);}
          sendResponse({success:false,state:submitted||draftInputsVerified?'needs_reconciliation':'needs_user_action',errorCode,error:draftInputsVerified?`Flow image/frame and full prompt are present and verified, but the workflow stopped at the Generate control/dispatch step: ${msg}`:msg,executionHandle:handle,userActionPrompt:draftInputsVerified?'Flow inputs are verified. Inspect the Generate button and current Flow composer state here; do not resend until reconciled.':'Inspect the Flow draft; no automatic retry.'});
        }
      })();
      break;
    }

    case 'POLL_FLOW_RESULT': {
      const handle = payload?.handle || payload;
      const resultIdentifier = handle?.resultIdentifier;
      const currentProjectId = GoogleFlowDOMDriver.getProjectId() || 'default_project';

      // CRITICAL FIX: Detect project navigation during execution
      if (handle?.projectId && handle.projectId !== currentProjectId) {
        if (activeFlowTask?.resultIdentifier === resultIdentifier) activeFlowTask = null;
        sendResponse({
          success: false,
          state: 'needs_reconciliation',
          errorCode: 'FLOW_PROJECT_CHANGED',
          error: `Active Flow project changed during execution (expected: '${handle.projectId}', current: '${currentProjectId}'). Cannot verify output safely.`,
          handle,
        });
        return true;
      }

      const cached=completedResults.get(resultIdentifier);
      if(cached){sendResponse(cached);return true;}
      const preparingTask = activeFlowTask;
      // A timed-out Canvas bridge can recover the active handle while Flow is
      // still attaching inputs. The snapshot is created only after that work
      // finishes, so keep polling this exact task instead of failing early.
      if (
        resultIdentifier &&
        !preSubmitSnapshots.has(resultIdentifier) &&
        preparingTask !== null &&
        preparingTask.resultIdentifier === resultIdentifier &&
        preparingTask.jobId === handle?.jobId &&
        preparingTask.itemId === handle?.itemId
      ) {
        sendResponse({success:true,state:'running',executionHandle:handle});
        return true;
      }
      // CRITICAL FIX: Snapshot must exist!
      // If snapshot is lost or missing, MUST report needs_reconciliation.
      // NEVER fallback to an empty Set which would falsely match old pre-existing media!
      if (!resultIdentifier || !preSubmitSnapshots.has(resultIdentifier)) {
        sendResponse({
          success: false,
          state: 'needs_reconciliation',
          errorCode: 'FLOW_SNAPSHOT_LOST',
          error: `Pre-submit snapshot for handle '${resultIdentifier || 'undefined'}' was not found. Cannot determine new media without risking old media match. Requires reconciliation.`,
          handle,
        });
        return true;
      }

      const snapshot = preSubmitSnapshots.get(resultIdentifier)!;

      // Check if Flow encountered generation failure
      const errorMsg = GoogleFlowDOMDriver.checkPageErrors();
      if (errorMsg) {
        preSubmitSnapshots.delete(resultIdentifier);
        if (activeFlowTask?.itemId === handle.itemId) activeFlowTask = null;
        sendResponse({
          success: false,
          state: 'failed',
          error: errorMsg,
          handle,
        });
        return true;
      }

      // Find media that appeared strictly after snapshot
      const tracked=requests.get(resultIdentifier);
      if(tracked&&!tracked.tile)tracked.tile=GoogleFlowDOMDriver.findNewGenerationTile(tracked)||undefined;
      const newMedia = GoogleFlowDOMDriver.findNewMediaOutput(snapshot,tracked?.prompt,tracked?.mediaType,tracked);
      if(tracked?.tile&&/Không thành công|Couldn't generate|Generation failed/i.test(tracked.tile.textContent||'')){
        activeFlowTask=null;sendResponse({success:false,state:'failed',errorCode:'FLOW_GENERATION_FAILED',error:'Google Flow reported this generation failed. Inspect the tile before retrying.',executionHandle:handle});return true;
      }
      if(tracked?.mediaType==='Video' && tracked.tile && (handle.autoDownload || (!newMedia && tracked.tile.querySelector('flow-video-tile img')))) {
        const thumbnail=tracked.tile.querySelector<HTMLImageElement>('flow-video-tile img.thumbnail');
        if(tracked.tile.querySelector('flow-pending-tile')||/\d+%/.test(tracked.tile.textContent||'')||!thumbnail?.complete||!thumbnail.naturalWidth){
          sendResponse({success:true,state:'running',executionHandle:handle});return true;
        }
        if(!handle.autoDownload){sendResponse({success:false,state:'needs_user_action',errorCode:'FLOW_VIDEO_MANUAL_EXPORT_REQUIRED',userActionPrompt:'Enable Auto download for DOM-rendered Flow videos or export the original manually.',executionHandle:handle});return true;}
        if(!pendingVideoExports.has(resultIdentifier)){
          tracked.tile.setAttribute('data-aiws-export',resultIdentifier);
          const title=tracked.tile.getAttribute('aria-label')||'';
          const task=chrome.runtime.sendMessage({action:'FLOW_EXPORT_VIDEO',payload:{token:resultIdentifier,title,projectId:handle.projectId}}).then(reply=>{
            console.info('[AI Workflow Studio] Export response',JSON.stringify({resultIdentifier,success:reply?.success,error:reply?.error,bytes:reply?.receipt?.bytes,filename:reply?.receipt?.filename}));
            if(!reply?.success)throw Error(reply?.error||'FLOW_EXPORT_FAILED');
            const result={success:true,state:'completed',outputs:[{id:resultIdentifier,url:reply.receipt.url,mimeType:'video/mp4'}],downloadReceipt:reply.receipt,executionHandle:handle};
            completedResults.set(resultIdentifier,result);activeFlowTask=null;return result;
          }).catch(error=>{
            // A failed 1080p menu interaction does not invalidate the generated
            // video. Keep the tile/handle, but permit an explicit export retry.
            pendingVideoExports.delete(resultIdentifier);
            return {success:false,state:'needs_user_action',errorCode:'FLOW_EXPORT_FAILED',error:error.message,executionHandle:handle};
          });
          pendingVideoExports.set(resultIdentifier,task);
        }
        pendingVideoExports.get(resultIdentifier)!.then(sendResponse);return true;
      }
      if (newMedia) {
        preSubmitSnapshots.delete(resultIdentifier);
        if (activeFlowTask?.itemId === handle.itemId) activeFlowTask = null;
        const result = {
          success: true,
          state: 'completed',
          outputs: [{ id: `flow_${Date.now()}`, url: newMedia.url, mimeType: newMedia.mimeType }],
          handle,
        };
        completedResults.set(resultIdentifier,result);
        if(completedResults.size>50)completedResults.delete(completedResults.keys().next().value!);
        sendResponse(result);
      } else {
        const startedAt = (tracked as any)?.createdAt || (activeFlowTask?.itemId === handle.itemId ? activeFlowTask?.startTime : undefined);
        const elapsed = startedAt ? Date.now() - startedAt : 0;
        const hasNewTile = tracked
          ? Array.from(document.querySelectorAll('flow-grid-tile-container')).some(t => !tracked.baselineTiles.has(t))
          : false;
        const hasPendingUi = Boolean(
          tracked?.tile ||
          hasNewTile ||
          document.querySelector('flow-pending-tile') ||
          document.querySelector('[role="progressbar"]')
        );
        const submitBtn = GoogleFlowDOMDriver.findSubmitButton() as HTMLButtonElement | null;
        const submitIdle = Boolean(submitBtn && !submitBtn.disabled && submitBtn.getAttribute('aria-disabled') !== 'true');
        const editor=GoogleFlowDOMDriver.findEditor();
        const draft=editor instanceof HTMLInputElement||editor instanceof HTMLTextAreaElement
          ? editor.value
          : editor?.innerText||'';
        const sameDraft=!!tracked&&!!editor&&flowPromptMatches(draft,tracked.prompt);
        let inputsReadyNow=false;
        let inputRecheckError='';
        if(tracked){
          try {
            FlowV2Driver.assertTrackedInputsReady(tracked.expectedReferenceCount||0,tracked.expectedFrames||{first:false,last:false});
            inputsReadyNow=true;
          } catch(error:any) {
            inputRecheckError=String(error?.message||error);
          }
        }
        if (elapsed > 30_000 && !hasPendingUi && submitIdle && tracked?.submissionAck === 'unconfirmed' && (tracked.submissionRetryCount||0)<1) {
          // The first click had no observable acknowledgement. Reconcile the
          // exact draft and repair only blank/lost inputs before one guarded
          // resend. Never do this after a tile or disabled-Generate ack, since
          // either can mean Flow accepted the original generation.
          tracked.submissionRetryCount=(tracked.submissionRetryCount||0)+1;
          console.warn('[AI Workflow Studio] Flow submission unconfirmed; repairing missing prompt/media before one guarded retry',JSON.stringify({resultIdentifier,projectId:handle.projectId,elapsedMs:elapsed,referenceCount:tracked.expectedReferenceCount||0,frames:tracked.expectedFrames}));
          void (async()=>{
            try {
              const editorNow=GoogleFlowDOMDriver.findEditor();
              const currentDraft=editorNow?GoogleFlowDOMDriver.editorText(editorNow):'';
              if(!sameDraft){
                if(currentDraft.trim())throw Error('FLOW_DRAFT_CHANGED_BY_USER: refusing to overwrite non-empty prompt text.');
                await GoogleFlowDOMDriver.ensurePrompt(tracked.prompt);
                const restoredEditor=GoogleFlowDOMDriver.findEditor();
                if(!restoredEditor||!flowPromptMatches(GoogleFlowDOMDriver.editorText(restoredEditor),tracked.prompt))throw Error('FLOW_PROMPT_REPAIR_FAILED: could not restore the original prompt.');
              }
              const uploadOnce=async(file:any)=>{
                let uploadFile=file;
                if(!file.base64&&file.url?.startsWith('https://flow.google.com/asb/')){
                  const read=await chrome.runtime.sendMessage({action:'FLOW_READ_ASB_IMAGE',payload:{url:file.url}});
                  if(!read?.success||!read.result?.base64)throw Error(read?.error||'FLOW_REFERENCE_ASB_UNAVAILABLE');
                  const mimeType=read.result.mimeType as string;
                  const extension=mimeType==='image/jpeg'?'jpg':mimeType==='image/webp'?'webp':'png';
                  uploadFile={...file,base64:read.result.base64,mimeType,name:`ai-studio-${String(file.id).replace(/[^a-z0-9_-]/gi,'_')}-${Date.now()}.${extension}`};
                }
                const upload=await chrome.runtime.sendMessage({action:'FLOW_ATTACH_FILE',payload:{file:uploadFile}});
                if(!upload?.success)throw Error(upload?.error||'FLOW_UPLOAD_FAILED');
                return upload.result;
              };
              await FlowV2Driver.attachInputs({refMedia:tracked.refMedia||[],frames:tracked.frames},uploadOnce);
              FlowV2Driver.assertFramesReady({frames:tracked.frames});
              FlowV2Driver.assertReferencesReady({refMedia:tracked.refMedia||[]});
              const repairedEditor=GoogleFlowDOMDriver.findEditor();
              if(!repairedEditor||!flowPromptMatches(GoogleFlowDOMDriver.editorText(repairedEditor),tracked.prompt))throw Error('FLOW_DRAFT_VERIFICATION_FAILED: repaired prompt does not match the submitted prompt.');
              const retryButton=await FlowV2Driver.wait(()=>{
                const button=GoogleFlowDOMDriver.findSubmitButton() as HTMLButtonElement|null;
                return button&&!button.disabled&&button.getAttribute('aria-disabled')!=='true'&&button;
              },'Generate enabled after Flow input repair');
              await GoogleFlowDOMDriver.submitAndConfirm(retryButton,tracked,async()=>{
                const reply=await chrome.runtime.sendMessage({action:'FLOW_ACTIVATE_GENERATE',payload:{projectId:handle.projectId}});
                if(!reply?.success)throw Error(reply?.error||'FLOW_GENERATE_RETRY_FAILED');
              });
              tracked.createdAt=Date.now();
              sendResponse({success:true,state:'running',stage:'submission_retry',message:'Flow had no submission acknowledgement; missing prompt/media were repaired and one guarded retry was sent.',executionHandle:handle});
            }catch(error:any){
              sendResponse({success:false,state:'needs_reconciliation',errorCode:'FLOW_SUBMISSION_REPAIR_FAILED',stage:'submit',error:`Flow did not acknowledge the first submission and the guarded prompt/media repair failed: ${error?.message||error}`,userActionPrompt:'Inspect the Flow composer and generated tiles. The workflow did not send another Generate action after the repair failed.',executionHandle:handle});
            }
          })();
          return true;
        }
        if (elapsed > 90_000 && !hasPendingUi && submitIdle) {
          const retried=(tracked?.submissionRetryCount||0)>0;
          const inputStateChanged=!!tracked?.inputsVerifiedAtSubmit&&(!sameDraft||!inputsReadyNow);
          sendResponse({
            success: false,
            state: 'needs_reconciliation',
            errorCode: tracked?.submissionAck==='new_tile'||tracked?.submissionAck==='generate_disabled'?'FLOW_SUBMISSION_ACK_WITHOUT_RESULT':retried?'FLOW_SUBMISSION_NOT_OBSERVED_AFTER_RETRY':inputStateChanged?'FLOW_SUBMISSION_INPUTS_CHANGED_ON_RECHECK':(tracked?.inputsVerifiedAtSubmit?'FLOW_GENERATE_STUCK_AFTER_INPUTS_VERIFIED':'FLOW_SUBMISSION_NOT_OBSERVED'),
            error: retried
              ? `Flow still shows the unchanged prompt and idle Generate button after one guarded retry; no generation tile/progress was observed after ${Math.round(elapsed / 1000)}s for task ${handle.jobId}/${handle.itemId}.`
              : tracked?.submissionAck==='new_tile'||tracked?.submissionAck==='generate_disabled'
                ? `Flow acknowledged the Generate action, but the result tile/progress was not available for this handle after ${Math.round(elapsed / 1000)}s. The prompt/media were not resent to avoid creating a duplicate task (${handle.jobId}/${handle.itemId}).`
              : inputStateChanged
                ? `The pre-submit inputs were verified, but the live recheck found ${!sameDraft?'the prompt is no longer an exact match':inputRecheckError||'a requested image/frame missing or not loaded'}. No automatic resend was made; inspect this Flow draft before reconciling task ${handle.jobId}/${handle.itemId}.`
              : tracked?.inputsVerifiedAtSubmit
                ? `Flow image/frame input(s) and full prompt were verified in the composer before Generate, but no generation tile/progress appeared after ${Math.round(elapsed / 1000)}s for task ${handle.jobId}/${handle.itemId}. The task is stuck at Flow's Generate acknowledgement/dispatch stage; do not add duplicate inputs.`
                : `No active Flow generation tile or progress was observed after ${Math.round(elapsed / 1000)}s for task ${handle.jobId}/${handle.itemId}.`,
            userActionPrompt: tracked?.submissionAck==='new_tile'||tracked?.submissionAck==='generate_disabled'?'Flow showed signs that the original Generate action was accepted. Inspect the Flow project before retrying to avoid a duplicate.':inputStateChanged?'Flow prompt or media changed after the pre-submit check. The workflow restores only blank/missing inputs when the original submission was unconfirmed. Inspect the Flow draft before another manual run.':tracked?.inputsVerifiedAtSubmit?'The exact prompt and loaded image/frame inputs were rechecked. One guarded resend is attempted only after an unconfirmed submission; inspect the Flow tab before another manual run.':'Inspect the Flow tab to verify whether generation started before retrying.',
            executionHandle: handle,
            handle,
          });
          return true;
        }
        sendResponse({
          success: true,
          state: 'running',
          handle,
        });
      }
      break;
    }

    case 'SCAN_FLOW_MEDIA': {
      if(location.hostname!=='flow.google.com'){sendResponse({success:false,error:'FLOW_PAGE_REQUIRED'});return true;}
      if(payload?.scanMore)window.scrollBy(0,window.innerHeight);
      const media=Array.from(document.querySelectorAll('flow-grid-tile-container')).flatMap(tile=>Array.from(tile.querySelectorAll('flow-image-tile img,flow-video-tile video')).map(el=>({url:(el as HTMLImageElement).src,name:tile.getAttribute('aria-label')||'Flow media',mimeType:el.tagName==='VIDEO'?'video/mp4':'image/png'}))).filter(m=>m.url?.startsWith('https://'));
      sendResponse({success:true,media});return true;
    }
    case 'READ_FLOW_MEDIA_BYTES': {
      if (location.hostname !== 'flow.google.com') {
        sendResponse({ success: false, errorCode: 'FLOW_PAGE_REQUIRED', error: 'Open flow.google.com to read Flow asset bytes.' });
        return true;
      }
      (async () => {
        try {
          const url = String(payload?.url || '');
          if (!url.startsWith('https://flow.google.com/')) {
            sendResponse({ success: false, errorCode: 'FLOW_INVALID_MEDIA_URL', error: 'Expected https://flow.google.com/ media URL.' });
            return;
          }
          const resp = await fetch(url, { credentials: 'include' });
          if (!resp.ok) {
            sendResponse({ success: false, errorCode: resp.status === 401 || resp.status === 403 ? 'FLOW_REFERENCE_AUTH_REQUIRED' : 'FLOW_REFERENCE_FETCH_FAILED', error: `Flow media HTTP ${resp.status}` });
            return;
          }
          const mime = (resp.headers.get('content-type') || 'image/png').split(';')[0].trim().toLowerCase();
          if (!/^image\/(png|jpeg|webp)$/i.test(mime)) {
            sendResponse({ success: false, errorCode: 'FLOW_REFERENCE_UNSUPPORTED_MIME', error: `Expected PNG/JPEG/WebP, got ${mime}` });
            return;
          }
          const buf = await resp.arrayBuffer();
          if (buf.byteLength === 0) {
            sendResponse({ success: false, errorCode: 'FLOW_REFERENCE_EMPTY_RESPONSE', error: 'Flow media returned 0 bytes.' });
            return;
          }
          if (buf.byteLength > 20 * 1024 * 1024) {
            sendResponse({ success: false, errorCode: 'FLOW_REFERENCE_TOO_LARGE', error: 'Flow media exceeds 20MB limit.' });
            return;
          }
          const bytes = new Uint8Array(buf);
          let binary = '';
          for (let i = 0; i < bytes.length; i += 0x8000) {
            binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
          }
          const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'image/webp' ? 'webp' : 'png';
          sendResponse({ success: true, base64: btoa(binary), mimeType: mime, bytes: buf.byteLength, name: `flow-ref-${payload?.refIndex || 1}.${ext}` });
        } catch (err: any) {
          sendResponse({ success: false, errorCode: 'FLOW_REFERENCE_FETCH_FAILED', error: err?.message || String(err) });
        }
      })();
      return true;
    }
    case 'CHECK_MUSE_STATUS': {
      const onMuse = /(^|\.)muse\.ai$/i.test(location.hostname);
      const isThreadPage = onMuse && /^\/thread(?:\/|$)/i.test(location.pathname);
      const login = Array.from(document.querySelectorAll('input')).some(e => /email|phone|mobile/i.test([e.name, e.type, e.getAttribute('aria-label')].join(' '))) || /Đăng nhập hoặc tạo tài khoản|Log in or sign up/i.test(document.body.innerText);
      let editor = document.querySelector<HTMLElement>('textarea[aria-label*="Nhắn tin" i], textarea[placeholder*="Nhắn tin" i], textarea[aria-label*="Message" i], textarea[placeholder*="Message" i], [contenteditable="true"][role="textbox"], textarea');
      if (!onMuse) {
        sendResponse({ ready: false, authenticated: false, errorCode: 'WRONG_PAGE', details: 'Open https://muse.ai to use Muse.' });
      } else if (login) {
        sendResponse({ ready: false, authenticated: false, errorCode: 'NOT_SIGNED_IN', details: 'Muse requires sign-in before running.' });
      } else if (!isThreadPage) {
        sendResponse({ ready: false, authenticated: true, errorCode: 'WRONG_PAGE', details: 'Open https://muse.ai/thread/new to use Muse Spark 1.3.' });
      } else if (!editor) {
        sendResponse({ ready: false, authenticated: true, errorCode: 'COMPOSER_NOT_READY', details: 'Muse composer is not ready on this page.' });
      } else {
        sendResponse({ ready: true, authenticated: true, details: 'Muse thread composer ready', executionHandle: activeMuseTask || undefined });
      }
      return true;
    }
    case 'SUBMIT_MUSE_PROMPT': {
      if (!/(^|\.)muse\.ai$/i.test(location.hostname)) {
        sendResponse({ success: false, state: 'needs_user_action', errorCode: 'MUSE_PAGE_REQUIRED', error: 'Open https://muse.ai first.' });
        return true;
      }
      if (!/^\/thread(?:\/|$)/i.test(location.pathname)) {
        sendResponse({ success: false, state: 'needs_user_action', errorCode: 'WRONG_PAGE', error: 'Open https://muse.ai/thread/new before sending a Muse prompt.' });
        return true;
      }
      if (activeMuseTask) {
        sendResponse({
          success: false,
          state: 'needs_reconciliation',
          errorCode: 'MUSE_PROJECT_BUSY',
          error: `Muse task ${activeMuseTask.jobId}/${activeMuseTask.itemId} is still active on this tab. Poll/reconcile it before submitting another.`,
          executionHandle: activeMuseTask,
        });
        return true;
      }
      let editor = document.querySelector<HTMLElement>('textarea[aria-label*="Nhắn tin" i], textarea[placeholder*="Nhắn tin" i], textarea[aria-label*="Message" i], textarea[placeholder*="Message" i], [contenteditable="true"][role="textbox"], textarea');
      if (!editor) {
        sendResponse({ success: false, state: 'needs_user_action', errorCode: 'MUSE_COMPOSER_NOT_FOUND', error: 'Muse prompt composer not found.' });
        return true;
      }
      let museEditor: HTMLElement = editor;
      const resultIdentifier = String(payload.resultIdentifier || `muse_${payload.jobId}_${payload.itemId}_${Date.now()}`);
      const beforeMedia = new Set(Array.from(document.querySelectorAll('video, img')).map(el => (el as HTMLMediaElement).currentSrc || (el as HTMLImageElement).src).filter(Boolean));
      preSubmitSnapshots.set(resultIdentifier, beforeMedia);
      requests.set(resultIdentifier, { prompt: payload.prompt || '', mediaType: payload.mediaType || 'Video', createdAt: Date.now(), baselineTiles: new Set(), baselineMedia: beforeMedia });
      const handle = { tabId: payload.tabId, jobId: payload.jobId, itemId: payload.itemId, resultIdentifier };
      activeMuseTask = { ...handle, startTime: Date.now() };

      (async () => {
        let submitted = false;
        let sendAttempted = false;
        try {
          const prompt = String(payload.prompt || '');
          const refs = Array.isArray(payload.refMedia) ? payload.refMedia : [];
          const queryEditor = () => document.querySelector<HTMLElement>('textarea[aria-label*="Nhắn tin" i], textarea[placeholder*="Nhắn tin" i], textarea[aria-label*="Message" i], textarea[placeholder*="Message" i], [contenteditable="true"][role="textbox"], textarea');
          const readEditor = () => {
            museEditor = queryEditor() || museEditor;
            return museEditor instanceof HTMLTextAreaElement || museEditor instanceof HTMLInputElement
              ? museEditor.value : museEditor.textContent || '';
          };
          const writePrompt = () => {
            museEditor = queryEditor() || museEditor;
            if (!museEditor.isConnected) throw Error('MUSE_COMPOSER_NOT_READY');
            museEditor.focus();
            if (museEditor instanceof HTMLTextAreaElement || museEditor instanceof HTMLInputElement) {
              // React-controlled composers ignore a plain .value assignment on some renders.
              const setter = Object.getOwnPropertyDescriptor(
                museEditor instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype,
                'value',
              )?.set;
              if (!setter) throw Error('MUSE_COMPOSER_SETTER_MISSING');
              setter.call(museEditor, prompt);
            } else {
              museEditor.textContent = prompt;
            }
            museEditor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: prompt }));
            museEditor.dispatchEvent(new Event('change', { bubbles: true }));
          };
          const mediaNames = refs.map((ref: any, i: number) => String(ref?.name || `ref-${i + 1}.png`));
          const composerRoot = () => {
            museEditor = queryEditor() || museEditor;
            const explicit = museEditor.closest('form, [data-testid*="composer" i], [data-testid*="prompt-input" i]');
            if (explicit) return explicit;
            let root: Element = museEditor.parentElement || museEditor;
            for (let scope: Element | null = root, depth = 0; scope && depth < 8; scope = scope.parentElement, depth++) {
              const hasSendControl = !!scope.querySelector('button, [role="button"], input[type="submit"]');
              const hasFileControl = !!scope.querySelector('input[type="file"]');
              const hasPreview = !!scope.querySelector('img[src^="blob:"], img[src^="data:image/"]');
              if (hasSendControl && (hasFileControl || hasPreview)) { root = scope; break; }
            }
            return root;
          };
          const initialPreviewSources = new Set(
            Array.from(composerRoot().querySelectorAll<HTMLImageElement>('img[src^="blob:"], img[src^="data:image/"]'))
              .map(image => image.currentSrc || image.src).filter(Boolean),
          );
          const getMuseFileInput = () => {
            const root = composerRoot();
            const scoped = root.querySelector<HTMLInputElement>('input[type="file"]');
            if (scoped) return scoped;
            const candidates = Array.from(document.querySelectorAll<HTMLInputElement>('input[type="file"]'));
            return candidates.find(input => /image/i.test(input.accept)) || candidates.find(input => input.files?.length) || candidates[0] || null;
          };
          const inputFilesMatch = () => {
            if (!refs.length) return true;
            const input = getMuseFileInput();
            const files = Array.from(input?.files || []);
            return files.length === refs.length && refs.every((ref: any, i: number) => {
              const expectedName = mediaNames[i];
              const expectedType = String(ref?.mimeType || 'image/png').toLowerCase();
              const expectedSize = Math.floor((String(ref?.base64 || '').length * 3) / 4) - (String(ref?.base64 || '').endsWith('==') ? 2 : String(ref?.base64 || '').endsWith('=') ? 1 : 0);
              const file = files[i];
              return file.name === expectedName && file.type.toLowerCase() === expectedType && file.size === expectedSize;
            });
          };
          const visibleReferencePreviewsMatch = () => {
            if (!refs.length) return true;

            // Muse clears input.files after ingesting some uploads. Count only
            // new previews in the composer, never unrelated thread/page images.
            const root = composerRoot();
            const text = (root as HTMLElement).innerText || '';
            const previews = Array.from(root.querySelectorAll<HTMLImageElement>('img[src^="blob:"], img[src^="data:image/"]'));
            const previewNames = previews.flatMap((image) => [image.alt, image.title, image.getAttribute('aria-label') || '']);
            if (mediaNames.every((name: string) => previewNames.includes(name))) return true;
            const added = previews.filter(image => !initialPreviewSources.has(image.currentSrc || image.src));
            return mediaNames.every((name: string) => text.includes(name)) || added.length >= refs.length;
          };
          const attachedRefs = () => inputFilesMatch() || visibleReferencePreviewsMatch();
          const waitForAttachedRefs = async (timeoutMs = 30_000) => {
            const startedAt = Date.now();
            const deadline = startedAt + timeoutMs;
            while (Date.now() < deadline) {
              // Prefer the actual composer thumbnails: Muse can clear input.files before
              // its asynchronous upload finishes rendering those attachment chips.
              if (visibleReferencePreviewsMatch()) return true;
              // Some Muse layouts keep the files in the input and do not expose thumbnails.
              // Accept that state only after giving the UI five seconds to render a preview.
              if (Date.now() - startedAt >= 5000 && inputFilesMatch()) return true;
              await new Promise(r => setTimeout(r, 500));
            }
            return attachedRefs();
          };
          const ensureReferenceMedia = async (force = false) => {
            if (!refs.length || (!force && attachedRefs())) return;
            const fileInput = getMuseFileInput();
            if (!fileInput) throw Error('MUSE_FILE_INPUT_NOT_FOUND');
            const dt = new DataTransfer();
            for (let i = 0; i < refs.length; i++) {
              const ref = refs[i];
              if (!ref?.base64) throw Error(`MUSE_REFERENCE_BYTES_MISSING: ref ${i + 1}`);
              const bin = atob(ref.base64);
              const bytes = new Uint8Array(bin.length);
              for (let j = 0; j < bin.length; j++) bytes[j] = bin.charCodeAt(j);
              dt.items.add(new File([bytes], mediaNames[i], { type: ref.mimeType || 'image/png' }));
            }
            if (dt.files.length !== refs.length) {
              throw Error(`MUSE_REFERENCE_COUNT_MISMATCH: expected ${refs.length}, attached ${dt.files.length}`);
            }
            fileInput.files = dt.files;
            fileInput.dispatchEvent(new Event('input', { bubbles: true }));
            fileInput.dispatchEvent(new Event('change', { bubbles: true }));
            if (!await waitForAttachedRefs()) throw Error('MUSE_REFERENCE_ATTACH_READBACK_MISMATCH');
          };
          // On the guarded pre-send retry, keep any attachment chips that Muse
          // finished rendering after the first readback check timed out.
          await ensureReferenceMedia(false);
          writePrompt();
          await new Promise(r => setTimeout(r, 150));
          if (readEditor() !== prompt) throw Error('MUSE_PROMPT_READBACK_MISMATCH');
          const originalThread = location.pathname.match(/^\/thread\/([^/]+)/)?.[1];
          const chatNodes = () => Array.from(document.querySelectorAll<HTMLElement>(
            '[role="log"], [aria-label="Tin nhắn chat"], [aria-label*="message" i], article',
          )).filter(node => node !== editor);
          const promptOccurrences = () => prompt.length ? chatNodes().reduce((count, node) => {
            const text = node.innerText || node.textContent || '';
            const needle = prompt.slice(0, 120);
            let index = 0;
            let matches = 0;
            while ((index = text.indexOf(needle, index)) !== -1) { matches++; index += needle.length; }
            return count + matches;
          }, 0) : 0;
          const baselinePromptCount = promptOccurrences();
          const accepted = () => {
            const thread = location.pathname.match(/^\/thread\/([^/]+)/)?.[1];
            if (thread && thread !== 'new' && thread !== originalThread) return true;
            if (promptOccurrences() > baselinePromptCount) return true;
            return Array.from(composerRoot().querySelectorAll<HTMLElement>('button, [role="button"], input[type="submit"]')).some(control => {
              const label = [control.getAttribute('aria-label'), control.getAttribute('title'), control.getAttribute('data-testid'), control.innerText].filter(Boolean).join(' ');
              return /stop|cancel|hủy|đang tạo|generating/i.test(label);
            });
          };
          const waitForAcceptance = async () => {
            const deadline = Date.now() + 25_000;
            while (Date.now() < deadline) {
              if (accepted()) return 'accepted' as const;
              const livePrompt = readEditor();
              // A blank composer can mean Muse accepted the request or that its
              // UI lost the draft. Wait for an independent thread/task signal
              // before treating it as submitted or attempting a repair.
              if (livePrompt !== prompt && livePrompt.trim()) return 'ambiguous' as const;
              await new Promise(r => setTimeout(r, 200));
            }
            if (accepted()) return 'accepted' as const;
            const livePrompt = readEditor();
            if (livePrompt.trim() && livePrompt !== prompt) return 'ambiguous' as const;
            return 'unchanged' as const;
          };
          const sendCurrentDraft = async () => {
            const sendBtn = await waitForMuseSendControl(museEditor);
            if (!sendBtn.isConnected || isMuseSendControlDisabled(sendBtn)) throw Error('MUSE_SEND_BUTTON_NOT_READY');
            sendAttempted = true;
            sendBtn.click();
            return waitForAcceptance();
          };
          let sendState = await sendCurrentDraft();
          if (sendState === 'ambiguous') {
            throw Error('MUSE_SUBMISSION_UNCERTAIN: Muse changed or consumed composer inputs without exposing a reliable task signal; refusing to resend and risk a duplicate.');
          }
          if (sendState === 'unchanged') {
            // No thread/task signal was observed after the first click. Restore
            // only missing inputs in the still-idle composer, then resend once.
            // Never overwrite a different prompt or resend after an ack.
            if (accepted()) throw Error('MUSE_SUBMISSION_UNCERTAIN: Muse accepted the first request during recheck.');
            const livePrompt = readEditor();
            if (livePrompt.trim() && livePrompt !== prompt) throw Error('MUSE_SUBMISSION_UNCERTAIN: prompt changed after the first send; refusing a duplicate submission.');
            if (!livePrompt.trim()) {
              writePrompt();
              await new Promise(r => setTimeout(r, 150));
            }
            await ensureReferenceMedia(false);
            if (readEditor() !== prompt || !await waitForAttachedRefs(5000)) throw Error('MUSE_INPUT_REPAIR_FAILED: prompt or reference image was not restored.');
            if (accepted()) throw Error('MUSE_SUBMISSION_UNCERTAIN: Muse accepted the first request during input repair.');
            const retryControl = await waitForMuseSendControl(museEditor);
            if (!retryControl.isConnected || isMuseSendControlDisabled(retryControl)) throw Error('MUSE_SUBMISSION_UNCERTAIN: send control is no longer ready after first submit.');
            sendState = await sendCurrentDraft();
            if (sendState !== 'accepted') throw Error('MUSE_SUBMIT_RETRY_NOT_ACCEPTED: one guarded retry was sent but Muse showed no acceptance signal; inspect the thread before another run.');
          }
          const threadId = location.pathname.match(/^\/thread\/([^/]+)/)?.[1];
          submitted = true;
          sendResponse({
            success: true,
            state: 'running',
            executionHandle: threadId && threadId !== 'new' ? { ...handle, threadId } : handle,
          });
        } catch (err: any) {
          const uncertain = submitted || sendAttempted;
          if (!uncertain) {
            activeMuseTask = null;
            preSubmitSnapshots.delete(resultIdentifier);
            requests.delete(resultIdentifier);
          }
          sendResponse({
            success: false,
            state: uncertain ? 'needs_reconciliation' : 'needs_user_action',
            errorCode: uncertain ? (String(err?.message || '').match(/\b(MUSE_[A-Z0-9_]+)\b/)?.[1] || 'MUSE_SUBMISSION_UNCERTAIN') : (String(err?.message || '').match(/\b([A-Z][A-Z0-9_]{3,})\b/)?.[1] || 'MUSE_SUBMIT_FAILED'),
            error: err?.message || String(err),
            executionHandle: uncertain ? handle : undefined,
          });
        }
      })();
      return true;
    }
    case 'POLL_MUSE_RESULT': {
      const handle = payload?.handle || payload;
      const resultIdentifier = handle?.resultIdentifier;
      const currentThreadMatch = location.pathname.match(/\/thread\/([a-zA-Z0-9_-]+)/);
      if (handle?.threadId && currentThreadMatch && currentThreadMatch[1] !== 'new' && currentThreadMatch[1] !== handle.threadId) {
        sendResponse({
          success: false,
          state: 'needs_reconciliation',
          errorCode: 'MUSE_THREAD_CHANGED',
          error: `Muse tab navigated to thread '${currentThreadMatch[1]}' (expected '${handle.threadId}').`,
          executionHandle: handle,
        });
        return true;
      }
      if (!resultIdentifier || !preSubmitSnapshots.has(resultIdentifier)) {
        sendResponse({ success: false, state: 'needs_reconciliation', errorCode: 'MUSE_SNAPSHOT_LOST', error: 'Muse pre-submit snapshot missing.' });
        return true;
      }
      const beforeMedia = preSubmitSnapshots.get(resultIdentifier)!;
      const tracked = requests.get(resultIdentifier);
      const requestedDurationSec = parseInt(String(handle?.duration || '10'), 10) || 10;
      const isUiOrAvatarVideo = (v: HTMLVideoElement) => {
        if (v.closest('[data-hatch-avatar-layer], header, nav, [aria-label*="avatar" i], [class*="avatar" i], [class*="mascot" i]')) return true;
        const meta = [v.className, v.getAttribute('aria-label'), v.getAttribute('title'), v.currentSrc || v.src].join(' ');
        if (/avatar|mascot|loading|spinner|idle|reviewing/i.test(meta)) return true;
        if (v.videoWidth > 0 && v.videoHeight > 0 && Math.max(v.videoWidth, v.videoHeight) < 128) return true;
        if (requestedDurationSec >= 8 && Number.isFinite(v.duration) && v.duration > 0 && v.duration < requestedDurationSec * 0.6) return true;
        return false;
      };
      const videos = Array.from(document.querySelectorAll<HTMLVideoElement>('video'))
        .filter(v => !isUiOrAvatarVideo(v))
        .map(v => v.currentSrc || v.src)
        .filter(u => u && !beforeMedia.has(u));
      const images = Array.from(document.querySelectorAll<HTMLImageElement>('img')).map(i => i.currentSrc || i.src).filter(u => u && !beforeMedia.has(u) && !/avatar|icon|logo/i.test(u));
      const foundUrl = videos[0] || (tracked?.mediaType === 'Image' ? images[0] : undefined);
      if (foundUrl) {
        (async () => {
          let outputUrl = foundUrl;
          let mimeType = videos[0] ? 'video/mp4' : 'image/png';
          if (/^blob:/i.test(foundUrl)) {
            try {
              const resp = await fetch(foundUrl);
              if (!resp.ok) throw Error(`HTTP ${resp.status}`);
              const ct = (resp.headers.get('content-type') || mimeType).split(';')[0].trim();
              const buf = await resp.arrayBuffer();
              if (buf.byteLength === 0 || buf.byteLength > 60 * 1024 * 1024) {
                throw Error(`Invalid blob size: ${buf.byteLength}`);
              }
              const bytes = new Uint8Array(buf);
              let binary = '';
              for (let i = 0; i < bytes.length; i += 0x8000) {
                binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
              }
              mimeType = ct;
              outputUrl = `data:${mimeType};base64,${btoa(binary)}`;
            } catch (err: any) {
              sendResponse({
                success: false,
                state: 'needs_reconciliation',
                errorCode: 'MUSE_BLOB_READ_FAILED',
                error: `Failed to read Muse blob output: ${err?.message || err}`,
                executionHandle: handle,
              });
              return;
            }
          }
          preSubmitSnapshots.delete(resultIdentifier);
          if (activeMuseTask?.resultIdentifier === resultIdentifier) activeMuseTask = null;
          sendResponse({
            success: true,
            state: 'completed',
            outputs: [{ id: resultIdentifier, url: outputUrl, mimeType }],
            executionHandle: handle,
          });
        })();
        return true;
      }
      const elapsed = tracked?.createdAt ? Date.now() - tracked.createdAt : 0;
      const logRoot = document.querySelector('[role="log"]') || document.body;
      const logText = ((logRoot as HTMLElement)?.innerText || logRoot.textContent || '') + '\n' + (document.body?.innerText || '');
      // Muse exposes detailed progress in the active task row in its Activity panel.
      // Read the row paired with the visible stop-task control so archived task history
      // cannot be mistaken for the current run's progress.
      const stopTaskButton = Array.from(document.querySelectorAll<HTMLButtonElement>('button'))
        .find(button => /stop task|dừng nhiệm vụ/i.test(button.getAttribute('aria-label') || ''));
      const activeTaskRow = stopTaskButton?.parentElement?.parentElement?.parentElement;
      const activeTaskButton = activeTaskRow?.querySelector<HTMLButtonElement>('button[type="button"]');
      const activeTaskLines = (activeTaskButton?.innerText || '').split('\n').map(s => s.trim()).filter(Boolean);
      const activeTaskText = activeTaskLines.slice(1, -1).join(' ');
      const statusText = activeTaskText || logText;
      const museStage = /delivered\b.*video|đã giao.*video/i.test(statusText)
        ? 'delivered'
        : /stitching|rendering.*video|đang ghép|đang kết xuất|building.*composite|compositing/i.test(statusText)
        ? 'stitching'
        : /placing.*(?:crystal|pearl|bead|charm)|đặt.*(?:đá|ngọc|hạt)/i.test(statusText)
        ? 'placing_details'
        : /checking|verifying|counting|analyzing|analysing|census|kiểm tra|đếm|phân tích/i.test(statusText)
        ? 'checking_frames'
        : /building matched start|creating bare.nail starting frame|building.*anchor|mid.stage anchor|tạo.*(?:frame|khung)|chuẩn bị.*(?:frame|khung)/i.test(statusText)
        ? 'preparing_frames'
        : /creating clip 2|clip 2|tạo clip 2/i.test(statusText)
        ? 'generating_clip_2'
        : /creating clip 1|clip 1|tạo clip 1/i.test(statusText)
        ? 'generating_clip_1'
        : /creating|generating|rendering|đang tạo|đang kết xuất/i.test(statusText)
        ? 'generating'
        : activeTaskText
        ? 'working'
        : 'submitted';
      if (elapsed > 300_000 && museStage === 'submitted') {
        sendResponse({ success: false, state: 'needs_reconciliation', errorCode: 'MUSE_SUBMISSION_NOT_OBSERVED', error: 'Muse may still be running — no new media observed after 300s.', executionHandle: handle });
        return true;
      }
      const threadMatch = location.pathname.match(/\/thread\/([a-zA-Z0-9_-]+)/);
      const nextHandle = threadMatch ? { ...handle, threadId: threadMatch[1] } : handle;
      sendResponse({ success: true, state: 'running', stage: museStage, executionHandle: nextHandle });
      return true;
    }
    case 'SUBMIT_CHATGPT_PROMPT':
    case 'SUBMIT_GROK_PROMPT':
    case 'SUBMIT_GEMINI_PROMPT': {
      const host = typeof window !== 'undefined' ? window.location?.hostname || '' : 'web provider';
      sendResponse({
        success: false,
        state: 'needs_user_action',
        errorCode: 'WEB_AUTOMATION_NOT_SUPPORTED',
        error: `Web DOM automation for ${host} is not yet supported. Please configure an API Key in Extension Settings.`,
        userActionPrompt: 'Configure your API Key in Settings to run this provider.',
      });
      break;
    }

    default:
      sendResponse({ success: false, error: 'UNKNOWN_CONTENT_ACTION' });
  }

  return true;
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
  const scope=globalThis as typeof globalThis & {__aiwsContentListener?: typeof handleContentMessage};
  if(scope.__aiwsContentListener)chrome.runtime.onMessage.removeListener(scope.__aiwsContentListener);
  chrome.runtime.onMessage.addListener(handleContentMessage);
  scope.__aiwsContentListener=handleContentMessage;
}

