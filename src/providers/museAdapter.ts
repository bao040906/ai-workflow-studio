import { BaseAdapter } from './baseAdapter';
import { ProviderCapabilities, ProviderJobRequest, ProviderJobResult } from '../domain/models';
import { encodeFlowImage } from './flow/mediaTransport';
import { reloadAndProbeTab } from './reloadAndProbeTab';

export class MuseAdapter extends BaseAdapter {
  private static submitLanes = new Map<number, Promise<void>>();
  private isHostedCanvas(): boolean {
    return typeof window !== 'undefined' &&
      window.location.hostname === 'ai-workflow-studio-canvas.ngocjbaor-1619.chatgpt.site';
  }
  readonly id = 'muse';
  readonly name = 'Muse (muse.ai)';
  readonly description = 'Muse Spark 1.3 Video & Image Generation (muse.ai)';
  readonly models = [
    { id: 'spark-1.3', name: 'Muse Spark 1.3', type: 'video' as const, defaultRatio: '9:16' },
  ];

  getCapabilities(): ProviderCapabilities {
    return {
      supportsTextToImage: true,
      supportsImageToImage: true,
      supportsTextToVideo: true,
      supportsImageToVideo: true,
      supportsRefVideo: false,
      supportsFrames: false,
      supportsIngredients: true,
      supportedRatios: ['1:1', '4:3', '3:4', '16:9', '9:16'],
      supportedResolutions: ['default'],
      supportedDurations: ['10s', '20s'],
      maxRefImages: 10,
      maxRefVideos: 0,
      maxQuantity: 1,
      supportsCancel: false,
      supportsPolling: true,
      supportsDownload: false,
    };
  }

  private async webBridge(action: string, payload?: any): Promise<any> {
    if (typeof window === 'undefined') throw Error('MUSE_RUNTIME_UNAVAILABLE');
    const requestId = `muse-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    return new Promise((resolve, reject) => {
      const timeoutMs = action === 'MUSE_WEB_SUBMIT' ? 120_000 : action === 'MUSE_WEB_POLL' ? 90_000 : 30_000;
      const timer = setTimeout(() => {
        window.removeEventListener('message', onMsg);
        reject(new Error(action === 'MUSE_WEB_POLL' ? 'MUSE_POLL_TIMEOUT' : 'MUSE_BRIDGE_TIMEOUT'));
      }, timeoutMs);
      const onMsg = (event: MessageEvent) => {
        if (event.source !== window || event.data?.source !== 'AIWS_EXTENSION_RESPONSE' || event.data?.requestId !== requestId) return;
        window.removeEventListener('message', onMsg);
        clearTimeout(timer);
        if (event.data.error) reject(new Error(event.data.error));
        else resolve(event.data.response);
      };
      window.addEventListener('message', onMsg);
      window.postMessage({ source: 'AIWS_CANVAS_REQUEST', requestId, action, payload }, window.location.origin);
    });
  }

  async getStatus(target?: { tabId?: number }): Promise<{ ready: boolean; authenticated: boolean; tabId?: number; details?: string; errorCode?: string }> {
    if (this.isHostedCanvas() || typeof chrome === 'undefined' || !chrome.tabs?.query) {
      try {
        return await this.webBridge('MUSE_WEB_STATUS', target);
      } catch (err: any) {
        return { ready: false, authenticated: false, errorCode: 'MUSE_BRIDGE_DISCONNECTED', details: err?.message || String(err) };
      }
    }
    let fallback: { ready: boolean; authenticated: boolean; tabId?: number; errorCode?: string; details?: string } | undefined;
    try {
      const tabs = target?.tabId !== undefined
        ? [await chrome.tabs.get(target.tabId)]
        : await chrome.tabs.query({ url: ['https://muse.ai/*', 'https://*.muse.ai/*'] });
      const isThread = (url?: string) => /^https:\/\/(?:[^/]+\.)?muse\.ai\/thread(?:\/|$)/i.test(url || '');
      const ordered = [...tabs].sort((a, b) => Number(isThread(b.url)) - Number(isThread(a.url)) || Number(!!b.active) - Number(!!a.active));
      if (!ordered.length) return { ready: false, authenticated: false, errorCode: 'TAB_NOT_FOUND', details: 'Open https://muse.ai/thread/new in the same browser profile.' };
      for (const tab of ordered) {
        if (tab?.id === undefined) continue;
        try {
          let probe;
          try {
            probe = await chrome.tabs.sendMessage(tab.id, { action: 'CHECK_MUSE_STATUS' });
          } catch (err: any) {
            if (!/Receiving end does not exist|Could not establish connection/i.test(err?.message || '')) throw err;
            await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
            probe = await chrome.tabs.sendMessage(tab.id, { action: 'CHECK_MUSE_STATUS' });
          }
          if (probe?.ready && probe?.authenticated) {
            return { ready: true, authenticated: true, tabId: tab.id, details: probe.details || 'Muse thread composer ready' };
          }
          if (probe) {
            fallback ??= { ready: false, authenticated: !!probe.authenticated, tabId: tab.id, errorCode: probe.errorCode || 'COMPOSER_NOT_READY', details: probe.details || 'Muse is not ready on this tab.' };
          }
        } catch (err: any) {
          fallback ??= { ready: false, authenticated: false, tabId: tab.id, errorCode: 'BRIDGE_DISCONNECTED', details: `Muse tab is open, but the extension cannot reach it: ${err?.message || err}. Reload the Muse tab and extension.` };
        }
      }
    } catch (err: any) {
      return { ready: false, authenticated: false, errorCode: 'BRIDGE_DISCONNECTED', details: err?.message || String(err) };
    }
    return fallback ?? { ready: false, authenticated: false, errorCode: 'TAB_NOT_FOUND', details: 'No Muse tab is open in this browser profile.' };
  }

  async submit(request: ProviderJobRequest): Promise<ProviderJobResult> {
    if (this.isHostedCanvas() || typeof chrome === 'undefined' || !chrome.tabs?.query) {
      try {
        return await this.webBridge('MUSE_WEB_SUBMIT', request);
      } catch (err: any) {
        return {
          success: false,
          state: 'needs_reconciliation',
          errorCode: 'MUSE_BRIDGE_TIMEOUT',
          stage: 'bridge',
          error: `[bridge] ${err?.message || err}`,
        };
      }
    }

    const status = await this.getStatus({ tabId: typeof request.options?.tabId === 'number' ? request.options.tabId : undefined });
    if (!status.ready || !status.authenticated || status.tabId === undefined) {
      return {
        success: false,
        state: 'needs_user_action',
        errorCode: status.errorCode || 'MUSE_NOT_READY',
        stage: 'content-script',
        error: status.details || 'Open https://muse.ai in your browser and sign in.',
        userActionPrompt: status.details || 'Open https://muse.ai in your browser and sign in.',
      };
    }

    const tabId = status.tabId;
    if (typeof chrome.tabs?.get === 'function' && typeof chrome.tabs?.update === 'function') {
      try {
        const currentTab = await chrome.tabs.get(tabId);
        if (currentTab?.url && !/https:\/\/muse\.ai\/thread\/new(?:\?|$)/i.test(currentTab.url)) {
          await chrome.tabs.update(tabId, { url: 'https://muse.ai/thread/new' });
          let navReady = false;
          for (let attempt = 0; attempt < 20; attempt++) {
            await new Promise((r) => setTimeout(r, 500));
            const t = await chrome.tabs.get(tabId).catch(() => null);
            if (!t?.url || !/https:\/\/muse\.ai\/thread\/new(?:\?|$)/i.test(t.url)) continue;
            const probe = await chrome.tabs.sendMessage(tabId, { action: 'CHECK_MUSE_STATUS' }).catch(() => null);
            if (probe?.ready && probe?.authenticated) {
              navReady = true;
              break;
            }
            if (probe && !probe.authenticated) {
              return {
                success: false,
                state: 'needs_user_action',
                errorCode: probe.errorCode || 'NOT_SIGNED_IN',
                stage: 'content-script',
                error: probe.details || 'Muse requires sign-in on https://muse.ai/thread/new.',
                userActionPrompt: 'Sign in on https://muse.ai/thread/new before running Muse.',
              };
            }
          }
          if (!navReady) {
            return {
              success: false,
              state: 'needs_user_action',
              errorCode: 'MUSE_THREAD_NEW_NOT_READY',
              stage: 'content-script',
              error: 'Muse tab did not finish loading https://muse.ai/thread/new.',
              userActionPrompt: 'Open https://muse.ai/thread/new and verify the composer is ready.',
            };
          }
        }
      } catch (navErr: any) {
        return {
          success: false,
          state: 'needs_user_action',
          errorCode: 'MUSE_NAVIGATION_FAILED',
          stage: 'content-script',
          error: `Could not navigate Muse tab to /thread/new: ${navErr?.message || navErr}`,
        };
      }
    }
    const previousLane = MuseAdapter.submitLanes.get(tabId) || Promise.resolve();
    let releaseLane!: () => void;
    const currentLane = new Promise<void>((r) => { releaseLane = r; });
    MuseAdapter.submitLanes.set(tabId, previousLane.then(() => currentLane, () => currentLane));
    await previousLane.catch(() => {});

    try {
      const encodedRefs = await Promise.all(
        (request.refMedia || []).map((r, idx) =>
          encodeFlowImage(r, r.id || `muse-ref-${idx}`, {
            jobId: request.jobId,
            itemId: request.itemId,
            nodeId: request.options?.nodeId,
          })
        )
      );
      const wireRefs = [];
      let flowTabId: number | undefined;
      for (let idx = 0; idx < encodedRefs.length; idx++) {
        const wire = encodedRefs[idx];
        if (wire.base64) {
          wireRefs.push(wire);
          continue;
        }
        if (wire.url && /^https:\/\/flow\.google\.com\/asb\//i.test(wire.url)) {
          if (flowTabId === undefined) {
            const flowTabs = await chrome.tabs.query({ url: 'https://flow.google.com/*' });
            const activeFlow = [...flowTabs].sort((a, b) => Number(!!b.active) - Number(!!a.active))[0];
            flowTabId = activeFlow?.id;
          }
          if (flowTabId === undefined) {
            return {
              success: false,
              state: 'needs_user_action',
              errorCode: 'MUSE_FLOW_TAB_NOT_FOUND',
              stage: 'normalize',
              error: `Open flow.google.com to read reference ${idx + 1} for Muse.`,
              userActionPrompt: 'Keep your Google Flow project tab open so Muse can read reference images.',
            };
          }
          const readRes = await chrome.tabs.sendMessage(flowTabId, {
            action: 'READ_FLOW_MEDIA_BYTES',
            payload: { url: wire.url, refIndex: idx + 1 },
          });
          if (!readRes?.success || !readRes?.base64) {
            return {
              success: false,
              state: 'needs_user_action',
              errorCode: readRes?.errorCode || 'MUSE_REFERENCE_READ_FAILED',
              stage: 'normalize',
              error: `Failed to read Flow reference ${idx + 1}: ${readRes?.error || 'missing bytes'}`,
              userActionPrompt: 'Ensure the Flow image is still accessible in your Flow tab.',
            };
          }
          wireRefs.push({
            ...wire,
            base64: readRes.base64,
            mimeType: readRes.mimeType || wire.mimeType || 'image/png',
            name: readRes.name || wire.name || `flow-ref-${idx + 1}.png`,
          });
        } else {
          return {
            success: false,
            state: 'needs_user_action',
            errorCode: 'MUSE_REFERENCE_BYTES_MISSING',
            stage: 'normalize',
            error: `MUSE_REFERENCE_BYTES_MISSING: ref ${idx + 1}`,
            userActionPrompt: 'Select a valid PNG/JPEG/WebP image for Muse.',
          };
        }
      }
      const submitPayload = {
        ...request,
        resultIdentifier: `muse_${request.jobId}_${request.itemId}`,
        tabId,
        refMedia: wireRefs,
      };
      const recoverActiveMuseTask = async () => {
        try {
          const status = await chrome.tabs.sendMessage(tabId, { action: 'CHECK_MUSE_STATUS' });
          const handle = status?.executionHandle;
          return handle?.jobId === request.jobId && handle?.itemId === request.itemId
            && handle?.resultIdentifier === submitPayload.resultIdentifier ? handle : undefined;
        } catch {
          return undefined;
        }
      };
      let res: any;
      try {
        res = await chrome.tabs.sendMessage(tabId, {
          action: 'SUBMIT_MUSE_PROMPT',
          payload: submitPayload,
        });
      } catch (sendError: any) {
        const recovered = await recoverActiveMuseTask();
        if (recovered) return { success: true, state: 'running', executionHandle: recovered };
        throw sendError;
      }
      if (res?.errorCode === 'MUSE_PROJECT_BUSY') {
        const recovered = await recoverActiveMuseTask();
        if (recovered) res = { success: true, state: 'running', executionHandle: recovered };
      }
      if (res?.errorCode === 'MUSE_SUBMISSION_NOT_ACCEPTED' && res?.state === 'needs_user_action' && !res?.executionHandle) {
        try {
          await reloadAndProbeTab(tabId, {
            action: 'CHECK_MUSE_STATUS',
            allowedUrl: /^https:\/\/(?:[^/]+\.)?muse\.ai\//i,
            label: 'MUSE',
            ready: (probe) => !!probe?.ready && !!probe?.authenticated,
          });
          res = await chrome.tabs.sendMessage(tabId, {
            action: 'SUBMIT_MUSE_PROMPT',
            payload: { ...submitPayload, retryAfterVerifiedNotAccepted: true },
          });
        } catch (retryError: any) {
          return {
            success: false,
            state: 'needs_user_action',
            errorCode: 'MUSE_SUBMISSION_RETRY_RELOAD_FAILED',
            stage: 'submit',
            error: `Muse proved the first click was not accepted, but reload/retry could not proceed: ${retryError?.message || retryError}`,
            userActionPrompt: 'Check that the same Muse thread is open and signed in, then run this node again.',
          };
        }
        if (res?.errorCode === 'MUSE_SUBMISSION_NOT_ACCEPTED') {
          return {
            success: false,
            state: 'needs_user_action',
            errorCode: 'MUSE_SUBMISSION_NOT_ACCEPTED_AFTER_RELOAD',
            stage: 'submit',
            error: res.error || 'Muse did not accept the command after one reload and retry.',
            userActionPrompt: 'The command was retried once after reload and is still not accepted. Inspect the Muse composer and connection.',
          };
        }
      }
      // A reference readback failure is safe to retry only when the content script
      // confirms it happened before the send control was clicked. Never repeat an
      // ambiguous/accepted submission, which could create a duplicate Muse task.
      if (
        res?.errorCode === 'MUSE_REFERENCE_ATTACH_READBACK_MISMATCH' &&
        res?.state === 'needs_user_action' &&
        !res?.executionHandle
      ) {
        await new Promise((resolve) => setTimeout(resolve, 5000));
        res = await chrome.tabs.sendMessage(tabId, {
          action: 'SUBMIT_MUSE_PROMPT',
          payload: { ...submitPayload, retryAfterReadback: true },
        });
      }
      if (res?.success && res?.executionHandle) {
        return { success: true, state: 'running', executionHandle: res.executionHandle, outputs: res.outputs };
      }
      if (res?.success) {
        const recovered = await recoverActiveMuseTask();
        if (recovered) return { success: true, state: 'running', executionHandle: recovered, outputs: res.outputs };
      }
      return {
        success: false,
        state: res?.state === 'needs_reconciliation' ? 'needs_reconciliation' : 'needs_user_action',
        errorCode: res?.errorCode || 'MUSE_SUBMIT_FAILED',
        stage: 'submit',
        error: res?.error || 'Muse content script did not confirm submission.',
        executionHandle: res?.executionHandle,
        userActionPrompt: res?.userActionPrompt || 'Inspect the muse.ai tab before retrying.',
      };
    } catch (err: any) {
      return {
        success: false,
        state: 'needs_reconciliation',
        errorCode: 'MUSE_SUBMIT_FAILED',
        stage: 'content-script',
        error: `Could not connect to muse.ai tab: ${err?.message || err}`,
        userActionPrompt: 'Ensure muse.ai tab is open and reload if needed.',
      };
    } finally {
      releaseLane();
    }
  }

  async getJobStatus(identifierOrHandle: string | any): Promise<ProviderJobResult> {
    const handle = typeof identifierOrHandle === 'object' ? identifierOrHandle : null;
    if (!handle || !handle.tabId || !handle.resultIdentifier) {
      return {
        success: false,
        state: 'needs_reconciliation',
        errorCode: 'MUSE_HANDLE_MISSING',
        stage: 'submit',
        error: 'Muse execution handle missing.',
      };
    }
    if (this.isHostedCanvas() || typeof chrome === 'undefined' || !chrome.tabs?.sendMessage) {
      try {
        return await this.webBridge('MUSE_WEB_POLL', handle);
      } catch (err: any) {
        return {
          success: false,
          state: 'needs_reconciliation',
          errorCode: 'MUSE_POLL_TIMEOUT',
          stage: 'bridge',
          error: `[bridge] ${err?.message || err}`,
          executionHandle: handle,
        };
      }
    }
    try {
      if (typeof chrome.tabs?.get === 'function') {
        const tab = await chrome.tabs.get(handle.tabId);
        if (!tab?.url || !/^https:\/\/([^/]+\.)?muse\.ai\//i.test(tab.url)) {
          return {
            success: false,
            state: 'needs_reconciliation',
            errorCode: 'MUSE_TAB_UNAVAILABLE',
            stage: 'content-script',
            error: `Muse tab ${handle.tabId} is no longer on muse.ai.`,
            executionHandle: handle,
          };
        }
      }
      const pollRes = await chrome.tabs.sendMessage(handle.tabId, {
        action: 'POLL_MUSE_RESULT',
        payload: { handle },
      });
      if (pollRes?.success && pollRes?.state === 'completed' && pollRes.outputs?.length > 0) {
        return { success: true, state: 'completed', outputs: pollRes.outputs, executionHandle: handle };
      }
      if (pollRes?.state === 'needs_reconciliation' || pollRes?.state === 'failed' || pollRes?.state === 'needs_user_action') {
        return {
          success: false,
          state: pollRes.state,
          errorCode: pollRes.errorCode || 'MUSE_GENERATION_FAILED',
          stage: 'submit',
          error: pollRes.error,
          executionHandle: handle,
        };
      }
      return {
        success: true,
        state: 'running',
        stage: pollRes?.stage,
        executionHandle: pollRes?.executionHandle || handle,
      };
    } catch (err: any) {
      return {
        success: false,
        state: 'needs_reconciliation',
        errorCode: 'MUSE_TAB_UNAVAILABLE',
        stage: 'content-script',
        error: `Muse tab ${handle.tabId} unreachable: ${err?.message || err}`,
        executionHandle: handle,
      };
    }
  }
}
