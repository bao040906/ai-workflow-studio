import { encodeFlowImage } from './flow/mediaTransport';
import { BaseAdapter } from './baseAdapter';
import {waitFlowTurn,flowFinished,flowLimited} from './flow/pacing';
import { ProviderCapabilities, ProviderJobRequest, ProviderJobResult } from '../domain/models';

export type FlowExecutionStage =
  | 'validate'
  | 'normalize'
  | 'bridge'
  | 'content-script'
  | 'Flow picker'
  | 'submit';

const SENSITIVE_KEY_RE = /^(base64|prompt|token|botToken|apiKey|authorization|secret|password)$/i;

function flowProjectIdFromUrl(rawUrl?: string | null): string | undefined {
  if (!rawUrl) return undefined;
  try {
    const url = new URL(rawUrl);
    if (url.origin !== 'https://flow.google.com') return undefined;
    const match = url.pathname.match(/(?:^|\/)project\/([a-zA-Z0-9_-]+)(?:\/|$)/i);
    return match?.[1];
  } catch {
    return undefined;
  }
}

export function sanitizeForLog(value: any, depth = 0): any {
  if (depth > 5 || value == null) return value;
  if (typeof value === 'string') {
    if (/^data:image\/[^;]+;base64,/i.test(value)) {
      return `[REDACTED_DATA_URL len=${value.length}]`;
    }
    if (value.length > 256 && /^[A-Za-z0-9+/=]+$/.test(value)) {
      return `[REDACTED_BASE64 len=${value.length}]`;
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeForLog(item, depth + 1));
  }
  if (typeof value === 'object') {
    if (typeof Blob !== 'undefined' && value instanceof Blob) {
      return `[Blob size=${value.size} type=${value.type}]`;
    }
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE_KEY_RE.test(k)) {
        out[k] = typeof v === 'string' ? `[REDACTED len=${v.length}]` : '[REDACTED]';
      } else {
        out[k] = sanitizeForLog(v, depth + 1);
      }
    }
    return out;
  }
  return value;
}

function extractErrorCode(message?: string): string | undefined {
  if (typeof message !== 'string') return undefined;
  const match = message.match(/\b([A-Z][A-Z0-9_]{3,})\b/);
  return match ? match[1] : undefined;
}

function hasValidExecutionHandle(handle: any, tabId?: number): boolean {
  return !!handle && Number.isInteger(handle.tabId) && handle.tabId > 0 &&
    (tabId === undefined || handle.tabId === tabId) &&
    typeof handle.resultIdentifier === 'string' && handle.resultIdentifier.length > 0;
}

function classifyResponseStage(errorCode?: string, message?: string): FlowExecutionStage {
  const combined = `${errorCode || ''} ${message || ''}`;
  if (/FLOW_LIBRARY_ASSET_NOT_FOUND|FLOW_UPLOAD_|FLOW_FILE_|FLOW_FRAME_|FLOW_WRONG_REFERENCE_TYPE|FLOW_DRAFT_NOT_EMPTY|FLOW_CONTROL_NOT_FOUND|uploaded image|asset picker|asset search|reference loaded/i.test(combined)) {
    return 'Flow picker';
  }
  if (/FLOW_REFERENCE_|FLOW_INVALID_FILE/i.test(combined)) {
    return 'normalize';
  }
  if (/FLOW_EXTENSION_NOT_CONNECTED|FLOW_BRIDGE_|FLOW_RUNTIME_UNAVAILABLE|FLOW_WEB_/i.test(combined)) {
    return 'bridge';
  }
  if (/FLOW_CONNECTION_NOT_READY|Receiving end does not exist|Could not establish connection|FLOW_TAB_/i.test(combined)) {
    return 'content-script';
  }
  return 'submit';
}

function traceA1FlowModel(stage: string, request: ProviderJobRequest): void {
  const nodeId = request.options?.nodeId;
  if (request.mediaType !== 'Video' || typeof nodeId !== 'string' || !nodeId.startsWith('a1_')) return;
  console.info('[A1 Flow model trace] ' + stage, JSON.stringify({
    mediaType: request.mediaType,
    model: typeof request.model === 'string' ? request.model : null,
  }));
}

export class FlowAdapter extends BaseAdapter {
  private usesCanvasWebBridge(): boolean {
    const origin = typeof location !== 'undefined' ? location.origin : '';
    return origin === 'https://ai-workflow-studio-canvas.ngocjbaor-1619.chatgpt.site' ||
      origin === 'http://127.0.0.1:5174';
  }

  private async webBridge(action: 'FLOW_WEB_STATUS' | 'FLOW_WEB_SUBMIT' | 'FLOW_WEB_POLL', payload?: any): Promise<any> {
    if (typeof window === 'undefined') throw Error('FLOW_RUNTIME_UNAVAILABLE');
    const requestId = `flow-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    return new Promise((resolve, reject) => {
      // Two frame uploads may need indexing and slot repair before Generate.
      // Keep the same request alive so Canvas cannot time out and invite a resend.
      const timeoutMs = action === 'FLOW_WEB_SUBMIT' ? 720_000 : action === 'FLOW_WEB_POLL' ? 90_000 : 30_000;
      const timer = setTimeout(() => {
        window.removeEventListener('message', onMessage);
        reject(new Error(action === 'FLOW_WEB_POLL' ? 'FLOW_POLL_TIMEOUT' : 'FLOW_BRIDGE_TIMEOUT'));
      }, timeoutMs);
      const onMessage = (event: MessageEvent) => {
        if (
          event.source !== window ||
          event.origin !== window.location.origin ||
          event.data?.source !== 'AIWS_EXTENSION_RESPONSE' ||
          event.data?.requestId !== requestId
        ) return;
        window.removeEventListener('message', onMessage);
        clearTimeout(timer);
        if (event.data.error) reject(new Error(event.data.error));
        else resolve(event.data.response);
      };
      window.addEventListener('message', onMessage);
      window.postMessage({ source: 'AIWS_CANVAS_REQUEST', requestId, action, payload }, window.location.origin);
    });
  }

  private async finishDownload(result: any, handle: any) {
    await flowFinished(String(handle.resultIdentifier));
    if (result.downloadReceipt?.bytes > 0) return result;
    if (!handle?.autoDownload) return result;
    const video = result.outputs?.find((o: any) => o.mimeType?.startsWith('video/'));
    if (!video) return result;
    // Flow's result URL is the original generation asset (usually 720p). Auto
    // download must go through the tile's Download > 1080p upscaled export in
    // the content/background export pipeline. Never silently save the 720p URL.
    return {
      success: false,
      state: 'needs_user_action',
      errorCode: 'FLOW_1080P_EXPORT_REQUIRED',
      stage: 'submit',
      error:
        'Google Flow returned the original video without an 1080p export receipt. Open the generated tile and retry Download > 1080p; the original 720p file was not downloaded.',
      executionHandle: handle,
    };
  }

  readonly id = 'flow';
  readonly name = 'Google Flow';
  readonly description = 'Google Flow Web & API Generation for Images and Videos';
  readonly models = [
    { id: 'current-image', name: 'Current Flow image model', type: 'image' as const },
    { id: 'current-video', name: 'Current Flow video model', type: 'video' as const },
  ];

  getCapabilities(): ProviderCapabilities {
    return {
      supportsTextToImage: true,
      supportsImageToImage: true,
      supportsTextToVideo: true,
      supportsImageToVideo: true,
      supportsRefVideo: false,
      supportsFrames: true,
      supportsIngredients: true,
      supportedRatios: ['16:9', '9:16', '1:1'],
      supportedResolutions: ['720p'],
      supportedDurations: ['default'],
      maxRefImages: 3,
      maxRefVideos: 0,
      maxQuantity: 1,
      supportsCancel: false,
      supportsPolling: true,
      supportsDownload: true,
    };
  }

  private static submitLanes = new Map<number, Promise<void>>();
  // Chrome and Cốc Cốc have separate tab/profile APIs. If the project tab does
  // not exist in this browser, open the requested project here instead of
  // incorrectly trying to reuse a different Flow project.
  private static targetProjectOpeners = new Map<string, Promise<chrome.tabs.Tab>>();

  private async flowTabsForProject(projectId?: string): Promise<chrome.tabs.Tab[]> {
    const tabs = await chrome.tabs.query({ url: 'https://flow.google.com/*' });
    if (!projectId) return tabs;

    const matching = tabs.filter((tab) => flowProjectIdFromUrl(tab.url) === projectId);
    if (matching.length) return matching;

    if (!/^[a-zA-Z0-9_-]+$/.test(projectId)) {
      throw Error('FLOW_PROJECT_ID_INVALID: refusing to open an invalid Flow project id');
    }

    let opening = FlowAdapter.targetProjectOpeners.get(projectId);
    if (!opening) {
      opening = (async () => {
        if (typeof chrome.tabs.create !== 'function' || typeof chrome.tabs.get !== 'function') {
          throw Error('FLOW_TARGET_PROJECT_NOT_OPEN: this browser cannot open the requested Flow project tab');
        }
        const created = await chrome.tabs.create({
          url: `https://flow.google.com/project/${encodeURIComponent(projectId)}`,
          active: true,
        });
        if (typeof created.id !== 'number') throw Error('FLOW_TARGET_PROJECT_TAB_ID_MISSING');

        const deadline = Date.now() + 45_000;
        let current = created;
        while (current.status !== 'complete' && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 250));
          current = await chrome.tabs.get(created.id);
        }
        if (current.status !== 'complete') {
          throw Error('FLOW_TARGET_PROJECT_LOAD_TIMEOUT: the requested Flow project did not finish loading');
        }
        return current;
      })();
      FlowAdapter.targetProjectOpeners.set(projectId, opening);
    }
    try {
      return [await opening];
    } finally {
      if (FlowAdapter.targetProjectOpeners.get(projectId) === opening) {
        FlowAdapter.targetProjectOpeners.delete(projectId);
      }
    }
  }

  async getStatus(target?: { projectId?: string; tabId?: number }): Promise<{
    ready: boolean;
    authenticated: boolean;
    details?: string;
    errorCode?: string;
    tabId?: number;
    projectId?: string;
    extensionId?: string;
    version?: string;
    executionHandle?: any;
  }> {
    if (this.usesCanvasWebBridge() || typeof chrome === 'undefined' || !chrome.tabs?.query) {
      try {
        return await this.webBridge('FLOW_WEB_STATUS', target);
      } catch (error: any) {
        return {
          ready: false,
          authenticated: false,
          errorCode: extractErrorCode(error.message) || 'FLOW_RUNTIME_UNAVAILABLE',
          details: error.message,
        };
      }
    }
    let tabs: chrome.tabs.Tab[] = [];
    if (target?.tabId !== undefined && typeof chrome.tabs.get === 'function') {
      let specificTab: chrome.tabs.Tab | undefined;
      let tabLookupError: any;
      try {
        specificTab = await chrome.tabs.get(target.tabId);
      } catch (error: any) {
        tabLookupError = error;
      }

      if (specificTab) {
        const actualProjectId = flowProjectIdFromUrl(specificTab?.url);
        if (actualProjectId && (!target.projectId || actualProjectId === target.projectId)) {
          tabs = [specificTab];
        } else if (target.projectId) {
          // tab ids are browser-local and can differ between Chrome and Cốc Cốc.
          // Resolve by project id first, then open that project in this browser.
          try {
            tabs = await this.flowTabsForProject(target.projectId);
          } catch (error: any) {
            return {
              ready: false,
              authenticated: false,
              errorCode: 'FLOW_TARGET_PROJECT_OPEN_FAILED',
              details: `Could not open the requested Flow project in this browser: ${error?.message || error}`,
            };
          }
        } else if (specificTab?.url?.startsWith('https://flow.google.com/')) {
          tabs = [specificTab];
        }
      } else if (target.projectId) {
        try {
          tabs = await this.flowTabsForProject(target.projectId);
        } catch (error: any) {
          return {
            ready: false,
            authenticated: false,
            errorCode: 'FLOW_TARGET_PROJECT_OPEN_FAILED',
            details: `Could not open the requested Flow project in this browser: ${error?.message || error}`,
          };
        }
      } else {
        return {
          ready: false,
          authenticated: false,
          errorCode: 'FLOW_TARGET_TAB_UNAVAILABLE',
          details: `Target Flow tab ${target.tabId} is unavailable: ${tabLookupError?.message || 'tab not found'}`,
        };
      }
    } else {
      try {
        tabs = await this.flowTabsForProject(target?.projectId);
      } catch (error: any) {
        return {
          ready: false,
          authenticated: false,
          errorCode: /FLOW_TARGET_PROJECT|FLOW_PROJECT_ID/.test(error?.message || '')
            ? 'FLOW_TARGET_PROJECT_OPEN_FAILED'
            : 'FLOW_TAB_QUERY_FAILED',
          details: /FLOW_TARGET_PROJECT|FLOW_PROJECT_ID/.test(error?.message || '')
            ? `Could not open the requested Flow project in this browser: ${error?.message || error}`
            : 'Cannot access Flow tabs: ' + (error?.message || error),
        };
      }
    }
    if (!tabs.length) {
      return {
        ready: false,
        authenticated: false,
        errorCode: 'FLOW_TAB_NOT_FOUND',
        details:
          'No Google Flow tab found in this browser profile. Open your Flow project in the same profile as AI Workflow Studio.',
      };
    }
    const diagnostics: string[] = [];
    for (const tab of [...tabs].sort((a, b) => Number(!!b.active) - Number(!!a.active))) {
      if (tab.id === undefined) continue;
      try {
        let state;
        try {
          state = await chrome.tabs.sendMessage(tab.id, { action: 'CHECK_STATUS' });
        } catch (connectionError: any) {
          if (!/Receiving end does not exist|Could not establish connection/i.test(connectionError.message || '')) {
            throw connectionError;
          }
          if (typeof chrome.scripting?.executeScript !== 'function') {
            throw Error(
              'Content script missing and scripting permission is unavailable. Reload Flow and check extension site access.'
            );
          }
          await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
          state = await chrome.tabs.sendMessage(tab.id, { action: 'CHECK_STATUS' });
        }
        if (state?.projectId && state?.editorPresent) {
          return {
            ready: true,
            authenticated: true,
            details: 'Flow project editor connected',
            tabId: tab.id,
            projectId: state.projectId,
            extensionId: chrome.runtime?.id,
            version: chrome.runtime?.getManifest?.().version,
            executionHandle: state?.executionHandle,
          };
        }
        diagnostics.push(
          'Tab ' +
            tab.id +
            ': ' +
            (state?.projectId ? 'prompt editor not found' : 'open a Flow project, not its home page')
        );
      } catch (error: any) {
        diagnostics.push(
          'Tab ' +
            tab.id +
            ': content script is not connected (' +
            error.message +
            '). Reload the Google Flow tab after reloading the extension.'
        );
      }
    }
    const hasHomeTab = diagnostics.some((d) => /open a Flow project, not its home page/i.test(d));
    return {
      ready: false,
      authenticated: hasHomeTab,
      errorCode: hasHomeTab ? 'FLOW_HOME_PAGE' : 'FLOW_CONNECTION_NOT_READY',
      details: diagnostics.join(' | '),
    };
  }

  async submit(request: ProviderJobRequest): Promise<ProviderJobResult> {
    traceA1FlowModel(this.usesCanvasWebBridge() ? 'canvas-adapter' : 'extension-adapter', request);
    let stage: FlowExecutionStage = 'validate';

    // 1. Parameter verification before submit
    if (request.quantity && request.quantity > 1) {
      return {
        success: false,
        state: 'failed',
        errorCode: 'CAPABILITY_UNAVAILABLE',
        stage,
        error: 'Batch quantity > 1 per submit is unavailable on Google Flow web. Use queue batching instead.',
      };
    }

    if (request.frames && request.mediaType !== 'Video') {
      return { success: false, state: 'failed', errorCode: 'INVALID_FRAME_MODE', stage, error: 'Frames require Video mode' };
    }
    if (request.frames && request.refMedia?.length) {
      return {
        success: false,
        state: 'failed',
        errorCode: 'FLOW_MIXED_INPUTS',
        stage,
        error: 'Choose frames OR ingredient references, not both',
      };
    }
    if ((request.refMedia?.length || 0) > 3 || request.refMedia?.some((r) => r.type === 'video')) {
      return {
        success: false,
        state: 'failed',
        errorCode: 'INVALID_REFERENCES',
        stage,
        error: 'Use up to 3 PNG/JPEG/WebP references',
      };
    }

    if (this.usesCanvasWebBridge() || typeof chrome === 'undefined' || !chrome.tabs?.query) {
      stage = 'bridge';
      try {
        const response = await this.webBridge('FLOW_WEB_SUBMIT', request);
        if (response?.success && response?.state === 'running' && !hasValidExecutionHandle(response.executionHandle)) {
          // The hosted Canvas must never start polling an empty/partial handle. Ask
          // the extension again for the exact active task on the same Flow project.
          let recovered: any;
          try {
            const liveStatus = await this.webBridge('FLOW_WEB_STATUS', {
              projectId: request.options?.projectId,
              tabId: request.options?.tabId,
            });
            const candidate = liveStatus?.executionHandle;
            if (hasValidExecutionHandle(candidate) && candidate.jobId === request.jobId && candidate.itemId === request.itemId) {
              recovered = candidate;
            }
          } catch {
            // Return an explicit reconciliation state below; do not poll or resend.
          }
          if (recovered) return { ...response, executionHandle: recovered };
          return {
            success: false,
            state: 'needs_reconciliation',
            errorCode: 'FLOW_SUBMISSION_HANDLE_MISSING',
            stage: 'submit',
            error: 'Flow returned a running response without a valid execution handle. The active task could not be matched to this job, so no poll or resend was attempted.',
            userActionPrompt: 'Inspect the existing Flow task and reconcile it before running this node again.',
          };
        }
        return response;
      } catch (error: any) {
        const msg = error?.message || String(error);
        const errorCode = extractErrorCode(msg) || 'FLOW_RUNTIME_UNAVAILABLE';
        const isTimeout = errorCode === 'FLOW_BRIDGE_TIMEOUT';
        return {
          success: false,
          state: isTimeout ? 'needs_reconciliation' : 'needs_user_action',
          errorCode,
          stage: 'bridge',
          error: `[bridge] ${msg}`,
        };
      }
    }

    stage = 'content-script';
    const targetProjectId = request.options?.projectId;
    const targetTabId = typeof request.options?.tabId === 'number' ? request.options.tabId : undefined;
    const status = await this.getStatus({ projectId: targetProjectId, tabId: targetTabId });
    if (!status.ready || !status.authenticated) {
      return {
        success: false,
        state: 'needs_user_action',
        errorCode: status.errorCode || 'FLOW_CONNECTION_NOT_READY',
        stage: 'content-script',
        error: status.details,
        userActionPrompt: status.details || 'Reload the Google Flow project tab and reconnect the extension.',
      };
    }

    try {
      if (typeof chrome !== 'undefined' && chrome.tabs) {
        const tabId = status.tabId;
        if (tabId !== undefined) {
          // Serialize submissions targeting the same Flow tab so parallel branches
          // never race on the single flow-base-prompt-box or mix reference images.
          const previousLane = FlowAdapter.submitLanes.get(tabId) || Promise.resolve();
          let releaseLane!: () => void;
          const currentLane = new Promise<void>((r) => {
            releaseLane = r;
          });
          FlowAdapter.submitLanes.set(tabId, previousLane.then(() => currentLane, () => currentLane));
          await previousLane.catch(() => {});

          try {
            // Flow's editor and upload controls are unreliable in a background tab.
            // Bring the exact project tab forward before touching its composer.
            if (typeof chrome.tabs.update === 'function') {
              try {
                await chrome.tabs.update(tabId, { active: true });
              } catch (error: any) {
                return {
                  success: false,
                  state: 'needs_user_action',
                  errorCode: 'FLOW_TAB_ACTIVATION_FAILED',
                  stage: 'content-script',
                  error: `Could not activate the target Flow project tab: ${error?.message || error}`,
                };
              }
            }
            stage = 'normalize';
            const transportCtx = {
              jobId: request.jobId,
              itemId: request.itemId,
              nodeId: request.options?.nodeId,
            };
            const wireRefs = await Promise.all(
              (request.refMedia || []).map((r, idx) => encodeFlowImage(r, r.id || `ref-${idx}`, transportCtx))
            );
            if (wireRefs.reduce((n, r) => n + (r.base64?.length || 0), 0) > 20 * 1024 * 1024) {
              throw Error('FLOW_REFERENCE_TOTAL_TOO_LARGE');
            }
            const wireFrames = request.frames
              ? {
                  firstFrame: request.frames.firstFrame
                    ? await encodeFlowImage(request.frames.firstFrame, 'first', transportCtx)
                    : undefined,
                  lastFrame: request.frames.lastFrame
                    ? await encodeFlowImage(request.frames.lastFrame, 'last', transportCtx)
                    : undefined,
                }
              : undefined;

            stage = 'content-script';
            const submitPayload = {
              ...request,
              refMedia: wireRefs,
              frames: wireFrames,
              tabId,
            };
            console.info(
              '[FlowAdapter] Dispatching SUBMIT_FLOW_PROMPT',
              JSON.stringify({
                mediaType: request.mediaType,
                model: typeof request.model === 'string' ? request.model : null,
              })
            );

            let response: any;
            await waitFlowTurn(async()=>{
              const id=request.options?.fileAgentBatchId;
              if(!id||!chrome.storage?.local)return false;
              const batch=(await chrome.storage.local.get('aiws_file_agent_batch')).aiws_file_agent_batch;
              return batch?.id===id&&batch.status==='stopped';
            });
            try {
              response = await chrome.tabs.sendMessage(tabId, {
                action: 'SUBMIT_FLOW_PROMPT',
                payload: submitPayload,
              });
            } catch (sendErr: any) {
              if (
                /Receiving end does not exist|Could not establish connection/i.test(sendErr?.message || '') &&
                typeof chrome.scripting?.executeScript === 'function'
              ) {
                console.warn('[FlowAdapter] Content receiver missing before submit; reconnecting content script once', {
                  tabId,
                  jobId: request.jobId,
                });
                await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
                const recheck = await chrome.tabs.sendMessage(tabId, { action: 'CHECK_STATUS' });
                if (!recheck?.projectId || !recheck?.editorPresent) {
                  throw Error('FLOW_CONNECTION_NOT_READY: Flow tab reloaded and editor is not ready');
                }
                response = await chrome.tabs.sendMessage(tabId, {
                  action: 'SUBMIT_FLOW_PROMPT',
                  payload: submitPayload,
                });
              } else {
                throw sendErr;
              }
            }

            if (response?.errorCode === 'FLOW_PREPARED_NOT_SUBMITTED') return response;
            if (response?.success) {
              stage = 'submit';
              let executionHandle = response.executionHandle || {
                tabId,
                projectId: response.projectId,
                jobId: request.jobId,
                itemId: request.itemId,
                resultIdentifier: response.resultIdentifier,
              };

              const hasValidHandle = (candidate: any) => hasValidExecutionHandle(candidate, tabId);

              // A stale/partially injected content script can acknowledge submit
              // without returning its snapshot handle. Recover the handle from the
              // same Flow tab before polling; never poll using an incomplete object.
              if (!hasValidHandle(executionHandle)) {
                try {
                  const liveStatus = await chrome.tabs.sendMessage(tabId, { action: 'CHECK_STATUS' });
                  const recovered = liveStatus?.executionHandle;
                  if (
                    hasValidHandle(recovered) &&
                    recovered.jobId === request.jobId &&
                    recovered.itemId === request.itemId
                  ) {
                    executionHandle = recovered;
                  }
                } catch {
                  // The explicit handle error below preserves the uncertain submit
                  // state and prevents an unsafe duplicate generation.
                }
              }

              if (!hasValidHandle(executionHandle)) {
                return {
                  success: false,
                  state: 'needs_reconciliation',
                  errorCode: 'FLOW_SUBMISSION_HANDLE_MISSING',
                  stage: 'submit',
                  error:
                    'Flow acknowledged the submission, but no valid result snapshot handle was returned or recoverable from the same tab. Inspect the Flow tab before retrying.',
                  userActionPrompt:
                    'Check whether the Flow generation started. Do not submit again until the current task is reconciled.',
                };
              }

              executionHandle.autoDownload = !!request.options?.autoDownload;
              executionHandle.managedDownload = !!request.options?.managedDownload;
              const pollRes = await chrome.tabs.sendMessage(tabId, {
                action: 'POLL_FLOW_RESULT',
                payload: { handle: executionHandle },
              });
              await flowLimited(String(pollRes?.errorCode||'')+' '+String(pollRes?.error||''));
              if(pollRes?.state==='failed'||pollRes?.state==='needs_user_action'||pollRes?.state==='needs_reconciliation')return {...pollRes,executionHandle};

              if (pollRes?.success && pollRes?.state === 'completed' && pollRes.outputs?.length > 0) {
                return this.finishDownload(
                  { ...pollRes, success: true, state: 'completed', outputs: pollRes.outputs, executionHandle },
                  executionHandle
                );
              }

              return {
                success: true,
                state: 'running',
                executionHandle,
              };
            }

            const respCode = response?.errorCode || extractErrorCode(response?.error);
            const respStage = classifyResponseStage(respCode, response?.error);
            const formatStageError = (s: string, msg: string) =>
              /^\[[a-z0-9_-]+\]\s/i.test(msg) ? msg : `[${s}] ${msg}`;

            if (response?.state === 'needs_user_action') {
              return {
                success: false,
                state: 'needs_user_action',
                errorCode: respCode || 'FLOW_ACTION_REQUIRED',
                stage: respStage,
                error: response.error ? formatStageError(respStage, response.error) : undefined,
                userActionPrompt: response.userActionPrompt || 'Please inspect Google Flow tab.',
                executionHandle: response?.executionHandle,
              };
            }

            await flowLimited(String(response?.errorCode||'')+' '+String(response?.error||''));
            if (response?.errorCode === 'CAPABILITY_UNAVAILABLE') {
              return {
                success: false,
                state: 'failed',
                errorCode: 'CAPABILITY_UNAVAILABLE',
                stage: 'validate',
                error: response.error,
              };
            }

            return {
              success: false,
              state:
                response?.state === 'needs_reconciliation'
                  ? 'needs_reconciliation'
                  : response?.state === 'failed'
                  ? 'failed'
                  : 'needs_user_action',
              errorCode: respCode || 'FLOW_INVALID_SUBMIT_RESPONSE',
              stage: respStage,
              error: response?.error
                ? formatStageError(respStage, response.error)
                : `[${respStage}] Flow content script returned no confirmed submission.`,
              userActionPrompt:
                response?.userActionPrompt || 'Inspect the existing Flow draft and task list before submitting again.',
              executionHandle: response?.executionHandle,
            };
          } finally {
            releaseLane();
          }
        }
      }
    } catch (err: any) {
      const rawMessage = err?.message || String(err);
      const errorCode =
        extractErrorCode(rawMessage) ||
        (stage === 'normalize'
          ? 'FLOW_REFERENCE_NORMALIZE_FAILED'
          : stage === 'content-script'
          ? 'FLOW_CONTENT_SCRIPT_FAILED'
          : 'FLOW_SUBMIT_FAILED');
      const finalStage = classifyResponseStage(errorCode, rawMessage) === 'bridge' ? 'bridge' : stage;

      console.warn(
        '[FlowAdapter] Submit failed',
        sanitizeForLog({ stage: finalStage, errorCode, message: rawMessage, jobId: request.jobId, itemId: request.itemId })
      );

      return {
        success: false,
        state: /FLOW_SUBMISSION_UNCERTAIN|FLOW_BRIDGE_TIMEOUT/.test(errorCode)
          ? 'needs_reconciliation'
          : 'needs_user_action',
        errorCode,
        stage: finalStage,
        error: /^\[[a-z0-9_-]+\]\s/i.test(rawMessage) ? rawMessage : `[${finalStage}] ${rawMessage}`,
        userActionPrompt: `Flow failed at stage "${finalStage}" (${errorCode}). Inspect the error and Flow tab before retrying.`,
      };
    }

    return {
      success: false,
      state: 'needs_user_action',
      errorCode: 'FLOW_TAB_NOT_FOUND',
      stage: 'content-script',
      error: '[content-script] No Flow tab selected.',
      userActionPrompt: 'Please ensure flow.google.com is open in your browser.',
    };
  }

  async getJobStatus(identifierOrHandle: string | any): Promise<ProviderJobResult> {
    const handle = typeof identifierOrHandle === 'object' ? identifierOrHandle : null;
    if (!hasValidExecutionHandle(handle)) {
      return {
        success: false,
        state: 'needs_reconciliation',
        errorCode: 'FLOW_HANDLE_MISSING',
        stage: 'submit',
        error: 'Execution handle missing. Cannot poll Flow result without valid handle and snapshot.',
      };
    }
    if (this.usesCanvasWebBridge() || typeof chrome === 'undefined' || !chrome.tabs?.sendMessage) {
      try {
        const result = await this.webBridge('FLOW_WEB_POLL', identifierOrHandle);
        return { ...result, executionHandle: result?.executionHandle || handle };
      } catch (error: any) {
        return {
          success: false,
          state: 'needs_reconciliation',
          errorCode: extractErrorCode(error.message) || 'FLOW_BRIDGE_DISCONNECTED',
          stage: 'bridge',
          executionHandle: handle,
          error: `[bridge] ${error.message}`,
        };
      }
    }

    try {
      if (typeof chrome !== 'undefined' && chrome.tabs) {
        if (typeof chrome.tabs.get === 'function') {
          const tab = await chrome.tabs.get(handle.tabId);
          if (!tab?.url || !tab.url.startsWith('https://flow.google.com/')) {
            return {
              success: false,
              state: 'needs_reconciliation',
              errorCode: 'FLOW_TAB_UNREACHABLE',
              stage: 'content-script',
              error: `Target tab ${handle.tabId} is no longer on flow.google.com.`,
              executionHandle: handle,
            };
          }
          if (handle.projectId && handle.projectId !== 'connected') {
            const actualProjectId = flowProjectIdFromUrl(tab.url);
            if (actualProjectId && actualProjectId !== handle.projectId) {
              return {
                success: false,
                state: 'needs_reconciliation',
                errorCode: 'FLOW_PROJECT_CHANGED',
                stage: 'content-script',
                error: `Active Flow project changed on tab ${handle.tabId} (expected '${handle.projectId}', got '${actualProjectId}').`,
                executionHandle: handle,
              };
            }
          }
        }
        const pollRes = await chrome.tabs.sendMessage(handle.tabId, {
          action: 'POLL_FLOW_RESULT',
          payload: { handle },
        });
        await flowLimited(String(pollRes?.errorCode||'')+' '+String(pollRes?.error||''));

        if (pollRes?.state === 'needs_reconciliation') {
          return {
            success: false,
            state: 'needs_reconciliation',
            errorCode: pollRes.errorCode || 'FLOW_SNAPSHOT_LOST',
            stage: 'submit',
            error: pollRes.error || 'Snapshot not found on page. Needs reconciliation.',
            executionHandle: handle,
          };
        }

        if (pollRes?.success && pollRes?.state === 'completed' && pollRes.outputs?.length > 0) {
          return this.finishDownload(
            { ...pollRes, success: true, state: 'completed', outputs: pollRes.outputs, executionHandle: handle },
            handle
          );
        }

        if (pollRes?.state === 'needs_user_action') return { ...pollRes, executionHandle: handle };
        if (pollRes?.state === 'failed') {
          return {
            success: false,
            state: 'failed',
            errorCode: pollRes.errorCode || 'FLOW_GENERATION_FAILED',
            stage: 'submit',
            error: pollRes.error,
            executionHandle: handle,
          };
        }

        return {
          success: true,
          state: 'running',
          stage: pollRes?.stage,
          message: pollRes?.message,
          executionHandle: handle,
        };
      }
    } catch (err: any) {
      const rawMessage = err?.message || String(err);
      const extractedCode = extractErrorCode(rawMessage);
      const isBridgeTimeout = extractedCode === 'FLOW_POLL_TIMEOUT' || extractedCode === 'FLOW_BRIDGE_TIMEOUT';
      const isBridgeDisconnected = extractedCode === 'FLOW_EXTENSION_NOT_CONNECTED' || extractedCode === 'FLOW_BRIDGE_DISCONNECTED' || extractedCode === 'FLOW_EXTENSION_CONTEXT_INVALIDATED';
      const finalStage = isBridgeTimeout || isBridgeDisconnected ? 'bridge' : 'content-script';
      const errorCode = extractedCode || 'FLOW_TAB_UNREACHABLE';
      const formattedError = isBridgeTimeout || isBridgeDisconnected
        ? (/^\[[a-z0-9_-]+\]\s/i.test(rawMessage) ? rawMessage : `[${finalStage}] ${rawMessage}`)
        : `Target tab ${handle.tabId} is no longer reachable: ${rawMessage}`;

      console.warn(
        '[FlowAdapter] Poll failed',
        sanitizeForLog({
          jobId: handle.jobId,
          itemId: handle.itemId,
          action: 'POLL_FLOW_RESULT',
          tabId: handle.tabId,
          stage: finalStage,
          state: 'needs_reconciliation',
          errorCode,
        })
      );

      return {
        success: false,
        state: 'needs_reconciliation',
        errorCode,
        stage: finalStage,
        error: formattedError,
        executionHandle: handle,
      };
    }

    return {
      success: true,
      state: 'running',
      executionHandle: handle,
    };
  }
}
