// @vitest-environment happy-dom
import { it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { FlowAdapter } from '../src/providers/flowAdapter';

const bridgeMainCode = fs.readFileSync(path.resolve(__dirname, '../public/canvas-bridge-main.js'), 'utf8');
const bridgeContentCode = fs.readFileSync(path.resolve(__dirname, '../public/canvas-bridge-content.js'), 'utf8');

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (window as any).__AIWS_CANVAS_BRIDGE_READY__;
  delete (window as any).__AIWS_BRIDGE_VERSION__;
});

it('passes the real project ID through hosted status and forwards Reset without submitting', async () => {
  window.location.href = 'https://ai-workflow-studio-canvas.ngocjbaor-1619.chatgpt.site/canvas';
  delete (globalThis as any).chrome;
  new Function(bridgeMainCode)();
  const messages: any[] = [];
  vi.spyOn(window,'postMessage').mockImplementation((message:any) => {
    if(message?.source!=='AIWS_CANVAS_REQUEST')return;
    messages.push(message);
    queueMicrotask(()=>window.dispatchEvent(new MessageEvent('message',{source:window,origin:location.origin,data:{source:'AIWS_EXTENSION_RESPONSE',requestId:message.requestId,response:{ready:true,authenticated:true,projectId:'new-project',tabId:44}}})));
  });
  const tabs = await (globalThis as any).chrome.tabs.query({url:'https://flow.google.com/*'});
  expect(tabs[0]).toMatchObject({id:44,url:'https://flow.google.com/project/new-project'});
  const status=await (globalThis as any).chrome.tabs.sendMessage(44,{action:'CHECK_STATUS'});
  expect(status.projectId).toBe('new-project');
  const reset=await new FlowAdapter().getStatus({rebind:true});
  expect(reset).toMatchObject({tabId:44,projectId:'new-project'});
  expect(messages.at(-1)).toMatchObject({action:'FLOW_WEB_STATUS',payload:{rebind:true}});
  expect(messages.every(message=>message.action!=='FLOW_WEB_SUBMIT')).toBe(true);
});

it('activates on hosted Canvas origin, resists legacy /assets/bridge.js overwrite, and polls real flowTabId', async () => {
  window.location.href = 'https://ai-workflow-studio-canvas.ngocjbaor-1619.chatgpt.site/canvas';
  delete (globalThis as any).chrome;

  // 1. Run canvas-bridge-main.js at document_start
  new Function(bridgeMainCode)();
  expect((globalThis as any).chrome?.tabs?.__aiwsBridgeVersion).toBe('1.6.106');

  // 2. Simulate legacy /assets/bridge.js overwriting globalThis.chrome
  Object.defineProperty(globalThis, 'chrome', {
    value: { tabs: { query: async () => [], sendMessage: async () => { throw Error('OLD_BRIDGE'); } } },
    configurable: true,
    writable: true,
  });
  expect((globalThis as any).chrome.tabs.__aiwsBridgeVersion).toBeUndefined();

  // Trigger DOMContentLoaded as HTML parsing finishes
  document.dispatchEvent(new Event('DOMContentLoaded'));
  expect((globalThis as any).chrome.tabs.__aiwsBridgeVersion).toBe('1.6.106');

  // 3. Verify POLL_FLOW_RESULT with real numeric tabId=17 (not virtualFlowTabId) routes to FLOW_WEB_POLL
  const postedRequests: any[] = [];
  const origPostMessage = window.postMessage.bind(window);
  vi.spyOn(window, 'postMessage').mockImplementation((msg: any, targetOrigin?: any) => {
    if (msg?.source === 'AIWS_CANVAS_REQUEST') {
      postedRequests.push(msg);
      queueMicrotask(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            source: window,
            origin: window.location.origin,
            data: {
              source: 'AIWS_EXTENSION_RESPONSE',
              requestId: msg.requestId,
              response: msg.action === 'FLOW_WEB_READ_IMAGE'
                ? { success: true, dataUrl: 'data:image/png;base64,aW1hZ2U=' }
                : { success: true, state: 'completed', outputs: [{ id: 'out-1', url: 'https://flow.google.com/asb/done', mimeType: 'image/png' }] },
            },
          })
        );
      });
      return;
    }
    return origPostMessage(msg, targetOrigin);
  });

  const pollRes = await (globalThis as any).chrome.tabs.sendMessage(17, {
    action: 'POLL_FLOW_RESULT',
    payload: { handle: { tabId: 17, projectId: '41f3e679', jobId: 'j1', itemId: 'i1', resultIdentifier: 'snap_1' } },
  });

  expect(postedRequests).toHaveLength(1);
  expect(postedRequests[0].action).toBe('FLOW_WEB_POLL');
  expect(postedRequests[0].payload.tabId).toBe(17);
  expect(pollRes.state).toBe('completed');

  const preview = await new FlowAdapter().getImageDataUrl('https://flow.google.com/asb/done');
  expect(preview).toBe('data:image/png;base64,aW1hZ2U=');
  expect(postedRequests[1].action).toBe('FLOW_WEB_READ_IMAGE');
  expect(postedRequests[1].payload.url).toBe('https://flow.google.com/asb/done');
});

it('canvas-bridge-content retries once on sleeping service worker and reports invalidated context clearly', async () => {
  window.location.href = 'https://ai-workflow-studio-canvas.ngocjbaor-1619.chatgpt.site/canvas';
  let attempts = 0;
  const runtime: any = {
    id: 'nlmgmdehaappbffckjgnddhbamamkmoh',
    lastError: undefined,
    sendMessage: vi.fn((_msg: any, cb: (res: any) => void) => {
      attempts++;
      if (attempts === 1) {
        runtime.lastError = { message: 'Could not establish connection. Receiving end does not exist.' };
        cb(undefined);
      } else {
        runtime.lastError = undefined;
        cb({ ready: true, authenticated: true, tabId: 42, extensionId: 'nlmgmdehaappbffckjgnddhbamamkmoh' });
      }
    }),
  };
  vi.stubGlobal('chrome', { runtime });

  new Function(bridgeContentCode)();

  const responses: any[] = [];
  const listener = (ev: MessageEvent) => {
    if (ev.data?.source === 'AIWS_EXTENSION_RESPONSE') responses.push(ev.data);
  };
  window.addEventListener('message', listener);

  window.dispatchEvent(
    new MessageEvent('message', {
      source: window,
      origin: window.location.origin,
      data: { source: 'AIWS_CANVAS_REQUEST', requestId: 'req-1', action: 'FLOW_WEB_STATUS' },
    })
  );

  await new Promise((r) => setTimeout(r, 250));
  expect(attempts).toBe(2);
  expect(responses[0].response.tabId).toBe(42);
  expect(responses[0].error).toBeUndefined();

  // Simulate extension reload (runtime.id disappears)
  runtime.id = undefined;
  window.dispatchEvent(
    new MessageEvent('message', {
      source: window,
      origin: window.location.origin,
      data: { source: 'AIWS_CANVAS_REQUEST', requestId: 'req-2', action: 'FLOW_WEB_STATUS' },
    })
  );
  await new Promise((r) => setTimeout(r, 50));
  expect(responses[1].error).toContain('FLOW_EXTENSION_CONTEXT_INVALIDATED');

  window.removeEventListener('message', listener);
});

it('canvas-bridge-content forwards Muse status through the extension', async () => {
  window.location.href = 'https://ai-workflow-studio-canvas.ngocjbaor-1619.chatgpt.site/canvas';
  const runtime: any = {
    id: 'extension-id',
    lastError: undefined,
    sendMessage: vi.fn((_msg: any, cb: (res: any) => void) => cb({ ready: false, authenticated: true, errorCode: 'WRONG_PAGE' })),
  };
  vi.stubGlobal('chrome', { runtime });
  new Function(bridgeContentCode)();
  const responses: any[] = [];
  const listener = (ev: MessageEvent) => {
    if (ev.data?.source === 'AIWS_EXTENSION_RESPONSE' && ev.data.requestId === 'muse-status') responses.push(ev.data);
  };
  window.addEventListener('message', listener);
  window.dispatchEvent(new MessageEvent('message', {
    source: window,
    origin: window.location.origin,
    data: { source: 'AIWS_CANVAS_REQUEST', requestId: 'muse-status', action: 'MUSE_WEB_STATUS' },
  }));
  await new Promise((r) => setTimeout(r, 0));
  expect(runtime.sendMessage).toHaveBeenCalledWith(
    { action: 'AIWS_CANVAS_BRIDGE', payload: { bridgeAction: 'MUSE_WEB_STATUS', payload: undefined } },
    expect.any(Function),
  );
  expect(responses[0].response.errorCode).toBe('WRONG_PAGE');
  window.removeEventListener('message', listener);
});

it('FlowAdapter.getJobStatus verifies live tab project matches execution handle before polling', async () => {
  const send = vi.fn();
  vi.stubGlobal('chrome', {
    tabs: {
      get: vi.fn().mockResolvedValue({ id: 17, url: 'https://flow.google.com/project/other-project' }),
      sendMessage: send,
    },
  });

  const res = await new FlowAdapter().getJobStatus({
    tabId: 17,
    projectId: '41f3e679-120a-48de-82c6-0f4fa9102af1',
    jobId: 'j1',
    itemId: 'i1',
    resultIdentifier: 'snap_1',
  });

  expect(res.state).toBe('needs_reconciliation');
  expect(res.errorCode).toBe('FLOW_PROJECT_CHANGED');
  expect(send).not.toHaveBeenCalled();
});

it('rejects FLOW_WEB_POLL timeout with FLOW_POLL_TIMEOUT instead of FLOW_EXTENSION_NOT_CONNECTED', async () => {
  vi.useFakeTimers();
  window.location.href = 'https://ai-workflow-studio-canvas.ngocjbaor-1619.chatgpt.site/canvas';
  delete (globalThis as any).chrome;
  new Function(bridgeMainCode)();

  const pollPromise = (globalThis as any).chrome.tabs.sendMessage('aiws-hosted-flow-tab', {
    action: 'POLL_FLOW_RESULT',
    payload: { handle: { tabId: 17, projectId: 'p1', jobId: 'j1', itemId: 'i1', resultIdentifier: 'r1' } },
  });
  const assertion = expect(pollPromise).rejects.toThrow(/FLOW_POLL_TIMEOUT/);
  await vi.advanceTimersByTimeAsync(90_000);
  await assertion;
  vi.useRealTimers();
});
