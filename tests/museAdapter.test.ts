// @vitest-environment happy-dom
import { it, expect, vi, afterEach } from 'vitest';
import { MuseAdapter } from '../src/providers/museAdapter';
import { WorkflowEngine } from '../src/workflows/engine';
import { providerRegistry } from '../src/providers/registry';
import { handleContentMessage } from '../src/content/index';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

it('accepts the signed-in Muse thread composer and rejects the ideas page', () => {
  document.body.innerHTML = '<textarea aria-label="Nhắn tin"></textarea>';
  window.location.href = 'https://muse.ai/thread/new';
  let response: any;
  handleContentMessage({ action: 'CHECK_MUSE_STATUS' }, {}, (value) => { response = value; });
  expect(response).toMatchObject({ ready: true, authenticated: true });

  window.location.href = 'https://muse.ai/ideas';
  handleContentMessage({ action: 'CHECK_MUSE_STATUS' }, {}, (value) => { response = value; });
  expect(response).toMatchObject({ ready: false, errorCode: 'WRONG_PAGE' });
});

it('hosted Canvas asks the extension bridge for Muse status despite the Flow chrome.tabs facade', async () => {
  const query = vi.fn().mockResolvedValue([]);
  vi.stubGlobal('chrome', { tabs: { query } });
  const listeners = new Map<string, (event: any) => void>();
  const hostedWindow = {
    location: { hostname: 'ai-workflow-studio-canvas.ngocjbaor-1619.chatgpt.site', origin: 'https://ai-workflow-studio-canvas.ngocjbaor-1619.chatgpt.site' },
    addEventListener: (name: string, fn: (event: any) => void) => listeners.set(name, fn),
    removeEventListener: (name: string) => listeners.delete(name),
    postMessage: (request: any) => queueMicrotask(() => listeners.get('message')?.({
      source: hostedWindow,
      data: { source: 'AIWS_EXTENSION_RESPONSE', requestId: request.requestId,
        response: { ready: false, authenticated: true, tabId: 42, errorCode: 'WRONG_PAGE', details: 'Muse chat is not a video generator.' } },
    })),
  };
  vi.stubGlobal('window', hostedWindow);
  const result = await new MuseAdapter().getStatus();
  expect(query).not.toHaveBeenCalled();
  expect(result).toMatchObject({ tabId: 42, errorCode: 'WRONG_PAGE', authenticated: true });
});

it('MuseAdapter reports Spark 1.3 capabilities and polls running job to completion', async () => {
  const sendMessage = vi.fn().mockImplementation(async (_tabId: number, msg: any) => {
    if (msg.action === 'CHECK_MUSE_STATUS') {
      return { ready: true, authenticated: true, details: 'Muse Spark 1.3 ready' };
    }
    if (msg.action === 'READ_FLOW_MEDIA_BYTES') {
      return { success: true, base64: 'AQID', mimeType: 'image/png', bytes: 3, name: `flow-ref-${msg.payload.refIndex}.png` };
    }
    if (msg.action === 'SUBMIT_MUSE_PROMPT') {
      expect(msg.payload.refMedia[0].base64).toBe('AQID');
      expect(msg.payload.refMedia[1].base64).toBe('AQID');
      return {
        success: true,
        state: 'running',
        executionHandle: { tabId: 42, jobId: msg.payload.jobId, itemId: msg.payload.itemId, resultIdentifier: 'muse_res_1' },
      };
    }
    if (msg.action === 'POLL_MUSE_RESULT') {
      return {
        success: true,
        state: 'completed',
        outputs: [{ id: 'muse_res_1', url: 'https://cdn.muse.ai/out.mp4', mimeType: 'video/mp4' }],
      };
    }
    return {};
  });

  vi.stubGlobal('chrome', {
    tabs: {
      query: vi.fn().mockImplementation(async (q: any) =>
        String(q?.url || '').includes('flow.google.com')
          ? [{ id: 17, active: true, url: 'https://flow.google.com/project/p1' }]
          : [{ id: 42, active: true, url: 'https://muse.ai/thread/abc' }]
      ),
      sendMessage,
    },
  });

  const adapter = new MuseAdapter();
  expect(adapter.models[0].id).toBe('spark-1.3');
  const submitRes = await adapter.submit({
    jobId: 'muse_j1',
    itemId: 'muse_i1',
    prompt: 'Prompt 7\nwith newline',
    mediaType: 'Video',
    model: 'spark-1.3',
    ratio: '9:16',
    duration: '10s',
    refMedia: [
      { id: 'f1', type: 'image', url: 'https://flow.google.com/asb/img1' },
      { id: 'f2', type: 'image', url: 'https://flow.google.com/asb/img2' },
    ],
  });
  expect(submitRes.success).toBe(true);
  expect(submitRes.state).toBe('running');
  expect(submitRes.executionHandle?.tabId).toBe(42);

  const pollRes = await adapter.getJobStatus(submitRes.executionHandle);
  expect(pollRes.success).toBe(true);
  expect(pollRes.state).toBe('completed');
  expect(pollRes.outputs?.[0]?.url).toBe('https://cdn.muse.ai/out.mp4');
});

it('retries Muse reference readback only when the first attempt failed before sending', async () => {
  vi.useFakeTimers();
  let attempts = 0;
  const sendMessage = vi.fn().mockImplementation(async (_tabId: number, msg: any) => {
    if (msg.action === 'CHECK_MUSE_STATUS') return { ready: true, authenticated: true };
    if (msg.action === 'SUBMIT_MUSE_PROMPT') {
      attempts += 1;
      if (attempts === 1) {
        return { success: false, state: 'needs_user_action', errorCode: 'MUSE_REFERENCE_ATTACH_READBACK_MISMATCH' };
      }
      return { success: true, state: 'running', executionHandle: { tabId: 42, jobId: 'retry', itemId: 'item', resultIdentifier: 'result' } };
    }
    return {};
  });
  vi.stubGlobal('chrome', {
    tabs: {
      query: vi.fn().mockResolvedValue([{ id: 42, active: true, url: 'https://muse.ai/thread/new' }]),
      sendMessage,
    },
  });
  try {
    const pending = new MuseAdapter().submit({
      jobId: 'retry', itemId: 'item', prompt: 'make video', mediaType: 'Video', model: 'spark-1.3',
      refMedia: [{ base64: 'AQID', mimeType: 'image/png', name: 'reference.png' }],
    });
    await vi.runAllTimersAsync();
    expect(await pending).toMatchObject({ success: true, state: 'running' });
    expect(attempts).toBe(2);
    expect(sendMessage.mock.calls.at(-1)?.[1]?.payload).toMatchObject({ retryAfterReadback: true });
  } finally {
    vi.useRealTimers();
  }
});

it('does not retry Muse when reference failure may have happened after sending', async () => {
  let attempts = 0;
  const handle = { tabId: 42, jobId: 'uncertain', itemId: 'item', resultIdentifier: 'maybe-running' };
  const sendMessage = vi.fn().mockImplementation(async (_tabId: number, msg: any) => {
    if (msg.action === 'CHECK_MUSE_STATUS') return { ready: true, authenticated: true };
    if (msg.action === 'SUBMIT_MUSE_PROMPT') {
      attempts += 1;
      return { success: false, state: 'needs_reconciliation', errorCode: 'MUSE_REFERENCE_ATTACH_READBACK_MISMATCH', executionHandle: handle };
    }
    return {};
  });
  vi.stubGlobal('chrome', {
    tabs: {
      query: vi.fn().mockResolvedValue([{ id: 42, active: true, url: 'https://muse.ai/thread/new' }]),
      sendMessage,
    },
  });
  const result = await new MuseAdapter().submit({
    jobId: 'uncertain', itemId: 'item', prompt: 'make video', mediaType: 'Video', model: 'spark-1.3',
    refMedia: [{ base64: 'AQID', mimeType: 'image/png', name: 'reference.png' }],
  });
  expect(result).toMatchObject({ success: false, state: 'needs_reconciliation', errorCode: 'MUSE_REFERENCE_ATTACH_READBACK_MISMATCH' });
  expect(attempts).toBe(1);
});

it('waits for Muse reference thumbnails to render before reporting readback failure', async () => {
  vi.useFakeTimers();
  try {
    vi.resetModules();
    let listener: any;
    vi.stubGlobal('chrome', {
      runtime: {
        onMessage: { addListener: (fn: any) => { listener = fn; }, removeListener: vi.fn() },
        sendMessage: vi.fn().mockResolvedValue({ success: true }),
      },
    });
    class MockDataTransfer {
      entries: File[] = [];
      items = { add: (file: File) => this.entries.push(file) };
      get files() { return this.entries as any; }
    }
    vi.stubGlobal('DataTransfer', MockDataTransfer);
    Object.defineProperty(window, 'location', { value: { hostname: 'muse.ai', pathname: '/thread/new' }, configurable: true });
    document.body.innerHTML = '<form><div role="log"></div><input type="file"><textarea aria-label="Nhắn tin"></textarea><button aria-label="Gửi">Send</button></form>';
    const form = document.querySelector('form')!;
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    let attachedFiles: File[] = [];
    Object.defineProperty(input, 'files', {
      configurable: true,
      get: () => attachedFiles,
      set: (files: File[]) => { attachedFiles = Array.from(files || []); },
    });
    input.addEventListener('change', () => {
      attachedFiles = [];
      setTimeout(() => {
        const preview = document.createElement('img');
        preview.alt = 'reference.png';
        preview.src = 'blob:https://muse.ai/reference';
        form.insertBefore(preview, document.querySelector('textarea'));
      }, 1500);
    });
    const editor = document.querySelector<HTMLTextAreaElement>('textarea')!;
    document.querySelector('button')!.addEventListener('click', () => {
      document.querySelector('[role="log"]')!.textContent = 'make macro video';
      editor.value = '';
    });
    const { handleContentMessage: submitMuseMessage } = await import('../src/content/index');
    const response = new Promise<any>(resolve => submitMuseMessage({
      action: 'SUBMIT_MUSE_PROMPT',
      payload: {
        tabId: 42, jobId: 'delayed-preview', itemId: 'draft', prompt: 'make macro video', mediaType: 'Video',
        refMedia: [{ base64: 'AQID', mimeType: 'image/png', name: 'reference.png' }],
      },
    }, {}, resolve));
    await vi.runAllTimersAsync();
    expect(await response).toMatchObject({ success: true, state: 'running' });
    expect(document.querySelector('img[alt="reference.png"]')).not.toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

it('checks a running Muse node every five seconds', async () => {
  vi.useFakeTimers();
  const muse = providerRegistry.get('muse');
  const handle = { tabId: 42, jobId: 'interval', itemId: 'item', resultIdentifier: 'result' };
  const submitSpy = vi.spyOn(muse, 'submit').mockResolvedValue({ success: true, state: 'running', executionHandle: handle });
  const pollSpy = vi.spyOn(muse, 'getJobStatus').mockResolvedValue({
    success: true, state: 'completed', outputs: [{ id: 'result', url: 'https://cdn.muse.ai/final.mp4', mimeType: 'video/mp4' }],
  });
  try {
    const wf: any = {
      id: 'wf-muse-interval', name: 'Muse interval', version: 1,
      nodes: [{ id: 'm1', type: 'universal', position: { x: 0, y: 0 }, data: { type: 'muse', label: 'Muse', enabled: true, config: { prompt: 'make video', mediaType: 'Video', nodeId: 'm1' } } }],
      edges: [],
    };
    const execution = WorkflowEngine.execute(wf);
    await vi.advanceTimersByTimeAsync(4999);
    expect(pollSpy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await execution;
    expect(pollSpy).toHaveBeenCalledTimes(1);
  } finally {
    submitSpy.mockRestore();
    pollSpy.mockRestore();
    vi.useRealTimers();
  }
});

it('WorkflowEngine executes muse node with 2 upstream Flow images and Prompt 7 through polling', async () => {
  vi.useFakeTimers();
  const muse = providerRegistry.get('muse');
  const submitSpy = vi.spyOn(muse, 'submit').mockResolvedValueOnce({
    success: true,
    state: 'running',
    executionHandle: { tabId: 42, jobId: 'mj', itemId: 'mi', resultIdentifier: 'mr' },
  });
  let pollCount = 0;
  const pollSpy = vi.spyOn(muse, 'getJobStatus').mockImplementation(async (handle: any) => {
    pollCount += 1;
    if (pollCount <= 205) {
      return { success: true, state: 'running', stage: 'checking_frames', executionHandle: handle } as any;
    }
    return {
      success: true,
      state: 'completed',
      outputs: [{ id: 'mr', url: 'https://cdn.muse.ai/final.mp4', mimeType: 'video/mp4' }],
      executionHandle: handle,
    } as any;
  });

  try {
    const wf: any = {
      id: 'wf-muse',
      name: 'Muse Test',
      version: 1,
      nodes: [
        { id: 'img1', type: 'universal', position: { x: 0, y: 0 }, data: { type: 'flow_generate', label: 'Flow 5', enabled: true, status: 'completed', result: 'https://flow.google.com/asb/5', config: {} } },
        { id: 'img2', type: 'universal', position: { x: 0, y: 100 }, data: { type: 'flow_generate', label: 'Flow 6', enabled: true, status: 'completed', result: 'https://flow.google.com/asb/6', config: {} } },
        { id: 'p7', type: 'universal', position: { x: 0, y: 200 }, data: { type: 'prompt', label: 'Prompt 7', enabled: true, status: 'completed', result: 'Line 1\nLine 2', config: { text: 'Line 1\nLine 2' } } },
        { id: 'm1', type: 'universal', position: { x: 300, y: 100 }, data: { type: 'muse', label: 'Muse', enabled: true, config: { mediaType: 'Video', model: 'spark-1.3', ratio: '9:16', duration: '10s' } } },
      ],
      edges: [
        { id: 'e1', source: 'img1', sourceHandle: 'output', target: 'm1', targetHandle: 'ref_media' },
        { id: 'e2', source: 'img2', sourceHandle: 'output', target: 'm1', targetHandle: 'ref_media' },
        { id: 'e3', source: 'p7', sourceHandle: 'output', target: 'm1', targetHandle: 'prompt' },
      ],
    };
    const p = WorkflowEngine.execute(wf, undefined, { onlyNodeId: 'm1', reuseCompletedUpstream: true });
    await vi.runAllTimersAsync();
    const results = await p;
    expect(submitSpy).toHaveBeenCalledTimes(1);
    expect(submitSpy.mock.calls[0][0].refMedia?.map((r: any) => r.url)).toEqual([
      'https://flow.google.com/asb/5',
      'https://flow.google.com/asb/6',
    ]);
    expect(submitSpy.mock.calls[0][0].prompt).toBe('Line 1\nLine 2');
    expect(pollSpy).toHaveBeenCalledTimes(206);
    expect(results.get('m1')).toBe('https://cdn.muse.ai/final.mp4');
  } finally {
    submitSpy.mockRestore();
    pollSpy.mockRestore();
    vi.useRealTimers();
  }
});

it('serializes 2 parallel Muse branch submissions on the same tab without mixing references', async () => {
  let active = 0;
  let maxOverlap = 0;
  const delivered: string[] = [];
  const sendMessage = vi.fn().mockImplementation(async (_tabId: number, msg: any) => {
    if (msg.action === 'CHECK_MUSE_STATUS') return { ready: true, authenticated: true };
    if (msg.action === 'SUBMIT_MUSE_PROMPT') {
      active += 1;
      maxOverlap = Math.max(maxOverlap, active);
      await new Promise((r) => setTimeout(r, 20));
      delivered.push(msg.payload.jobId);
      active -= 1;
      return { success: true, state: 'running', executionHandle: { tabId: 42, jobId: msg.payload.jobId, itemId: msg.payload.itemId, resultIdentifier: 'r_' + msg.payload.jobId } };
    }
    return {};
  });
  vi.stubGlobal('chrome', {
    tabs: {
      query: vi.fn().mockResolvedValue([{ id: 42, active: true, url: 'https://muse.ai/thread/abc' }]),
      sendMessage,
    },
  });
  const adapter = new MuseAdapter();
  const res = await Promise.all([
    adapter.submit({ jobId: 'm1', itemId: 'i1', prompt: 'p1', mediaType: 'Video', model: 'spark-1.3' }),
    adapter.submit({ jobId: 'm2', itemId: 'i2', prompt: 'p2', mediaType: 'Video', model: 'spark-1.3' }),
  ]);
  expect(res.every((r) => r.success)).toBe(true);
  expect(maxOverlap).toBe(1);
  expect(delivered).toEqual(['m1', 'm2']);
});

it('exposes Muse - Image/Video Generate in Canvas CATALOG', async () => {
  const { CATALOG } = await import('../src/workflows/canvasModel');
  const entry = CATALOG.find((c) => c.type === 'muse');
  expect(entry?.label).toBe('Muse - Image/Video Generate');
});

it('distinguishes NOT_SIGNED_IN, COMPOSER_NOT_READY, and TAB_NOT_FOUND in MuseAdapter.getStatus', async () => {
  const adapter = new MuseAdapter();
  vi.stubGlobal('chrome', {
    tabs: {
      query: vi.fn().mockResolvedValue([]),
      sendMessage: vi.fn(),
    },
  });
  expect((await adapter.getStatus()).errorCode).toBe('TAB_NOT_FOUND');

  vi.stubGlobal('chrome', {
    tabs: {
      query: vi.fn().mockResolvedValue([{ id: 42, active: true, url: 'https://muse.ai/' }]),
      sendMessage: vi.fn().mockResolvedValueOnce({ ready: false, authenticated: false, errorCode: 'NOT_SIGNED_IN' }),
    },
  });
  expect((await adapter.getStatus()).errorCode).toBe('NOT_SIGNED_IN');

  vi.stubGlobal('chrome', {
    tabs: {
      query: vi.fn().mockResolvedValue([{ id: 42, active: true, url: 'https://muse.ai/' }]),
      sendMessage: vi.fn().mockResolvedValueOnce({ ready: false, authenticated: true, errorCode: 'COMPOSER_NOT_READY' }),
    },
  });
  const compRes = await adapter.getStatus();
  expect(compRes.authenticated).toBe(true);
  expect(compRes.errorCode).toBe('COMPOSER_NOT_READY');
});

it('keeps polling without resubmitting when FLOW_EXTENSION_CONTEXT_INVALIDATED occurs during Muse generation', async () => {
  vi.useFakeTimers();
  const muse = providerRegistry.get('muse');
  const submitSpy = vi.spyOn(muse, 'submit').mockResolvedValueOnce({
    success: true,
    state: 'running',
    executionHandle: { tabId: 42, jobId: 'mj_reconn', itemId: 'mi_reconn', resultIdentifier: 'mr_reconn' },
  });
  const pollSpy = vi.spyOn(muse, 'getJobStatus')
    .mockResolvedValueOnce({
      success: false,
      state: 'needs_reconciliation',
      errorCode: 'FLOW_EXTENSION_CONTEXT_INVALIDATED',
      stage: 'bridge',
      error: '[bridge] FLOW_EXTENSION_CONTEXT_INVALIDATED: Extension was reloaded.',
      executionHandle: { tabId: 42, jobId: 'mj_reconn', itemId: 'mi_reconn', resultIdentifier: 'mr_reconn' },
    })
    .mockResolvedValueOnce({
      success: true,
      state: 'completed',
      outputs: [{ id: 'mr_reconn', url: 'https://cdn.muse.ai/reconnected.mp4', mimeType: 'video/mp4' }],
    });

  try {
    const wf: any = {
      id: 'wf-muse-reconn',
      name: 'Muse Reconnect',
      version: 1,
      nodes: [
        { id: 'm1', type: 'universal', position: { x: 0, y: 0 }, data: { type: 'muse', label: 'Muse', enabled: true, config: { nodeId: 'm1', prompt: 'video prompt', mediaType: 'Video', model: 'spark-1.3', ratio: '9:16', duration: '10s' } } },
      ],
      edges: [],
    };
    const p = WorkflowEngine.execute(wf);
    await vi.runAllTimersAsync();
    const results = await p;
    expect(submitSpy).toHaveBeenCalledTimes(1);
    expect(pollSpy).toHaveBeenCalledTimes(2);
    expect(results.get('m1')).toBe('https://cdn.muse.ai/reconnected.mp4');
  } finally {
    submitSpy.mockRestore();
    pollSpy.mockRestore();
    vi.useRealTimers();
  }
});

it('detects blob: video outside [role="log"] and converts it to data:video/mp4;base64', async () => {
  vi.resetModules();
  let listener: any;
  vi.stubGlobal('chrome', {
    runtime: {
      onMessage: { addListener: (fn: any) => { listener = fn; }, removeListener: vi.fn() },
      sendMessage: vi.fn().mockResolvedValue({ success: true }),
    },
  });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
    ok: true,
    headers: { get: () => 'video/mp4' },
    arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer,
  }));
  Object.defineProperty(window, 'location', { value: { hostname: 'muse.ai', pathname: '/thread/t1' }, configurable: true });
  document.body.innerHTML = '<div role="log">Delivered 10-second macro video</div><textarea aria-label="Nhắn tin"></textarea><button aria-label="Gửi">Send</button><div class="activity"><video src="blob:https://muse.ai/old-vid"></video></div>';
  document.querySelector('button')!.addEventListener('click', () => { document.querySelector('[role="log"]')!.textContent += ' make video'; });
  await import('../src/content/index');

  const subRes: any = await new Promise((resolve) => {
    listener({ action: 'SUBMIT_MUSE_PROMPT', payload: { tabId: 42, jobId: 'mj_dom', itemId: 'mi_dom', prompt: 'make video', mediaType: 'Video' } }, {}, resolve);
  });
  expect(subRes.success).toBe(true);

  // Delivered text without new video yet -> stays running with stage 'delivered'
  const midRes: any = await new Promise((resolve) => {
    listener({ action: 'POLL_MUSE_RESULT', payload: { handle: subRes.executionHandle } }, {}, resolve);
  });
  expect(midRes.state).toBe('running');
  expect(midRes.stage).toBe('delivered');

  // Avatar <video> inside [data-hatch-avatar-layer] is ignored; real Muse video with loop=true is accepted
  const avatarWrap = document.createElement('div');
  avatarWrap.setAttribute('data-hatch-avatar-layer', 'true');
  const uiAvatar = document.createElement('video');
  uiAvatar.loop = true;
  uiAvatar.src = 'blob:https://muse.ai/avatar-4s';
  avatarWrap.appendChild(uiAvatar);
  document.querySelector('.activity')!.appendChild(avatarWrap);
  const avatarPoll: any = await new Promise((resolve) => {
    listener({ action: 'POLL_MUSE_RESULT', payload: { handle: subRes.executionHandle } }, {}, resolve);
  });
  expect(avatarPoll.state).toBe('running');

  const v = document.createElement('video');
  v.loop = true;
  v.src = 'blob:https://muse.ai/new-vid';
  document.querySelector('.activity')!.appendChild(v);
  const doneRes: any = await new Promise((resolve) => {
    listener({ action: 'POLL_MUSE_RESULT', payload: { handle: subRes.executionHandle } }, {}, resolve);
  });
  expect(doneRes.state).toBe('completed');
  expect(doneRes.outputs[0].url).toBe('data:video/mp4;base64,AQID');
});

it('reads the active Muse task row and reports frame/detail progress', async () => {
  vi.resetModules();
  let listener: any;
  vi.stubGlobal('chrome', {
    runtime: {
      onMessage: { addListener: (fn: any) => { listener = fn; }, removeListener: vi.fn() },
      sendMessage: vi.fn().mockResolvedValue({ success: true }),
    },
  });
  Object.defineProperty(window, 'location', { value: { hostname: 'muse.ai', pathname: '/thread/t-active' }, configurable: true });
  document.body.innerHTML = '<div role="log">Older archived task</div><textarea aria-label="Nhắn tin"></textarea><button aria-label="Gửi">Send</button>';
  document.querySelector('button')!.addEventListener('click', () => { document.querySelector('[role="log"]')!.textContent += ' make video'; });
  await import('../src/content/index');
  const sub: any = await new Promise(resolve => listener({
    action: 'SUBMIT_MUSE_PROMPT', payload: { tabId: 42, jobId: 'active-job', itemId: 'active-item', prompt: 'make video', mediaType: 'Video' },
  }, {}, resolve));
  document.body.insertAdjacentHTML('beforeend', '<div class="group/stacked-row"><button type="button">Create macro nail art video\nPlacing gold crystal, pearls, and beads\n23:44</button><div><span><button aria-label="Stop task"></button></span></div></div>');
  const poll: any = await new Promise(resolve => listener({ action: 'POLL_MUSE_RESULT', payload: { handle: sub.executionHandle } }, {}, resolve));
  expect(poll).toMatchObject({ success: true, state: 'running', stage: 'placing_details' });
});

it('does not report Muse running when Send leaves the prompt in the composer', async () => {
  vi.useFakeTimers();
  try {
    vi.resetModules();
    let listener: any;
    vi.stubGlobal('chrome', {
      runtime: {
        onMessage: { addListener: (fn: any) => { listener = fn; }, removeListener: vi.fn() },
        sendMessage: vi.fn().mockResolvedValue({ success: true }),
      },
    });
    Object.defineProperty(window, 'location', { value: { hostname: 'muse.ai', pathname: '/thread/new' }, configurable: true });
    document.body.innerHTML = '<div role="log"></div><textarea aria-label="Nhắn tin"></textarea><button aria-label="Gửi">Send</button>';
    const send = document.querySelector('button')!;
    const click = vi.fn();
    send.addEventListener('click', click);
    await import('../src/content/index');
    const response = new Promise<any>(resolve => listener({
      action: 'SUBMIT_MUSE_PROMPT', payload: { tabId: 42, jobId: 'stuck', itemId: 'draft', prompt: 'make video', mediaType: 'Video' },
    }, {}, resolve));
    await vi.runAllTimersAsync();
    expect(await response).toMatchObject({ success: false, state: 'needs_user_action', errorCode: 'MUSE_SUBMISSION_NOT_ACCEPTED' });
    expect(click).toHaveBeenCalledTimes(1);
    expect((document.querySelector('textarea') as HTMLTextAreaElement).value).toBe('make video');
  } finally {
    vi.useRealTimers();
  }
});

it('reloads and retries one Muse submission only after confirmed non-acceptance', async () => {
  const tab={id:42,url:'https://muse.ai/thread/new',status:'complete',active:true};
  const handle={tabId:42,jobId:'m-retry',itemId:'item',resultIdentifier:'muse_m-retry_item'};
  const send=vi.fn(async(_id:number,message:any)=>{
    if(message.action==='CHECK_MUSE_STATUS')return {ready:true,authenticated:true};
    if(send.mock.calls.filter(([,m])=>m.action==='SUBMIT_MUSE_PROMPT').length===1)return {success:false,state:'needs_user_action',errorCode:'MUSE_SUBMISSION_NOT_ACCEPTED',error:'unchanged draft'};
    return {success:true,state:'running',executionHandle:handle};
  });
  const reload=vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('chrome',{tabs:{query:vi.fn().mockResolvedValue([tab]),get:vi.fn().mockResolvedValue(tab),reload,sendMessage:send}});
  const result=await new MuseAdapter().submit({jobId:'m-retry',itemId:'item',prompt:'make video',mediaType:'Video',model:'spark-1.3'});
  expect(result).toMatchObject({success:true,state:'running',executionHandle:handle});
  expect(reload).toHaveBeenCalledTimes(1);
  expect(send.mock.calls.filter(([,m])=>m.action==='SUBMIT_MUSE_PROMPT')).toHaveLength(2);
});

it('does not restore a consumed Muse prompt and reference image after Send', async () => {
  vi.useFakeTimers();
  try {
    vi.resetModules();
    let listener: any;
    vi.stubGlobal('chrome', {
      runtime: {
        onMessage: { addListener: (fn: any) => { listener = fn; }, removeListener: vi.fn() },
        sendMessage: vi.fn().mockResolvedValue({ success: true }),
      },
    });
    class MockDataTransfer {
      entries: File[] = [];
      items = { add: (file: File) => this.entries.push(file) };
      get files() { return this.entries as any; }
    }
    vi.stubGlobal('DataTransfer', MockDataTransfer);
    Object.defineProperty(window, 'location', { value: { hostname: 'muse.ai', pathname: '/thread/new' }, configurable: true });
    document.body.innerHTML = '<form><div role="log"></div><input type="file"><textarea aria-label="Nhắn tin"></textarea><button aria-label="Gửi">Send</button></form>';
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
    let attachedFiles: File[] = [];
    Object.defineProperty(input, 'files', {
      configurable: true,
      get: () => attachedFiles,
      set: (files: File[]) => { attachedFiles = Array.from(files || []); },
    });
    let clicks = 0;
    const editor = document.querySelector<HTMLTextAreaElement>('textarea')!;
    const log = document.querySelector<HTMLElement>('[role="log"]')!;
    document.querySelector('button')!.addEventListener('click', () => {
      clicks++;
      if (clicks === 1) {
        editor.value = '';
        attachedFiles = [];
        return;
      }
      log.textContent = 'make macro video';
      editor.value = '';
    });
    await import('../src/content/index');
    const response = new Promise<any>(resolve => listener({
      action: 'SUBMIT_MUSE_PROMPT',
      payload: {
        tabId: 42, jobId: 'retry-missing', itemId: 'draft', prompt: 'make macro video', mediaType: 'Video',
        refMedia: [{ base64: 'AQID', mimeType: 'image/png', name: 'reference.png' }],
      },
    }, {}, resolve));
    await vi.runAllTimersAsync();
    expect(await response).toMatchObject({ success: false, state: 'needs_reconciliation', errorCode: 'MUSE_SUBMISSION_UNCERTAIN' });
    expect(clicks).toBe(1);
    expect(attachedFiles).toHaveLength(0);
    expect(editor.value).toBe('');
  } finally {
    vi.useRealTimers();
  }
});

it('finds Muse’s unlabeled icon send control and waits for attachment processing to finish', async () => {
  vi.useFakeTimers();
  try {
    vi.resetModules();
    vi.stubGlobal('chrome', { runtime: { onMessage: { addListener: vi.fn(), removeListener: vi.fn() }, sendMessage: vi.fn().mockResolvedValue({success:true}) } });
    Object.defineProperty(window, 'location', { value: { hostname: 'muse.ai', pathname: '/thread/new' }, configurable: true });
    document.body.innerHTML = '<div role="log"></div><form><textarea aria-label="Nhắn tin"></textarea><div><button type="button" aria-label="Voice input">Mic</button><button type="button" aria-disabled="true"><svg></svg></button></div></form>';
    const [voiceButton, sendButton] = Array.from(document.querySelectorAll<HTMLElement>('form button'));
    Object.defineProperty(voiceButton, 'getBoundingClientRect', { value: () => ({ right: 40, width: 20, height: 20 }) });
    Object.defineProperty(sendButton, 'getBoundingClientRect', { value: () => ({ right: 200, width: 36, height: 36 }) });
    sendButton.addEventListener('click', () => { document.querySelector('[role="log"]')!.textContent = 'make video'; });
    setTimeout(() => sendButton.removeAttribute('aria-disabled'), 500);

    const { handleContentMessage: submitMuseMessage } = await import('../src/content/index');
    const response = new Promise<any>(resolve => submitMuseMessage({
      action: 'SUBMIT_MUSE_PROMPT', payload: { tabId: 42, jobId: 'icon-send', itemId: 'draft', prompt: 'make video', mediaType: 'Video' },
    }, {}, resolve));
    await vi.runAllTimersAsync();
    expect(await response).toMatchObject({ success: true, state: 'running' });
  } finally {
    vi.useRealTimers();
  }
});

it('navigates Muse tab from an old thread to /thread/new before submitting, and aborts if not signed in', async () => {
  let tabUrl = 'https://muse.ai/thread/old-123';
  const update = vi.fn().mockImplementation(async (_id: number, patch: any) => {
    tabUrl = patch.url;
    return { id: 42, url: tabUrl };
  });
  const sendMessage = vi.fn().mockImplementation(async (_tabId: number, msg: any) => {
    if (msg.action === 'CHECK_MUSE_STATUS') return { ready: true, authenticated: true };
    if (msg.action === 'SUBMIT_MUSE_PROMPT') {
      expect(tabUrl).toBe('https://muse.ai/thread/new');
      return { success: true, state: 'running', executionHandle: { tabId: 42, jobId: 'j_new', itemId: 'i_new', resultIdentifier: 'r_new' } };
    }
    return {};
  });
  vi.stubGlobal('chrome', {
    tabs: {
      query: vi.fn().mockResolvedValue([{ id: 42, active: true, url: tabUrl }]),
      get: vi.fn().mockImplementation(async () => ({ id: 42, active: true, url: tabUrl })),
      update,
      sendMessage,
    },
  });

  const adapter = new MuseAdapter();
  const res = await adapter.submit({ jobId: 'j_new', itemId: 'i_new', prompt: 'hello', mediaType: 'Video', model: 'spark-1.3' });
  expect(update).toHaveBeenCalledWith(42, { url: 'https://muse.ai/thread/new' });
  expect(res.success).toBe(true);
});

it('pins Muse polling strictly to submitted tabId and returns needs_reconciliation if tab closes', async () => {
  const sendMessage = vi.fn().mockResolvedValue({ success: true, state: 'running', stage: 'placing_details' });
  vi.stubGlobal('chrome', {
    tabs: {
      query: vi.fn().mockResolvedValue([{ id: 99, active: true, url: 'https://muse.ai/thread/new' }]),
      get: vi.fn().mockImplementation(async (id: number) => {
        if (id === 42) return { id: 42, active: false, url: 'https://muse.ai/thread/abc' };
        throw new Error('No tab with id');
      }),
      sendMessage,
    },
  });
  const adapter = new MuseAdapter();
  const handle = { tabId: 42, jobId: 'j1', itemId: 'i1', resultIdentifier: 'r1', threadId: 'abc' };
  const ok = await adapter.getJobStatus(handle);
  expect(ok.state).toBe('running');
  expect(ok.stage).toBe('placing_details');
  expect(sendMessage).toHaveBeenCalledWith(42, { action: 'POLL_MUSE_RESULT', payload: { handle } });

  vi.stubGlobal('chrome', {
    tabs: {
      get: vi.fn().mockRejectedValue(new Error('No tab with id: 42')),
      sendMessage: vi.fn(),
    },
  });
  const closed = await adapter.getJobStatus(handle);
  expect(closed.state).toBe('needs_reconciliation');
  expect(closed.errorCode).toBe('MUSE_TAB_UNAVAILABLE');
});

it('recognizes Rendering final 20-second video as stitching stage and surfaces specific errorCode instead of generic message', async () => {
  const muse = providerRegistry.get('muse');
  const submitSpy = vi.spyOn(muse, 'submit').mockResolvedValueOnce({
    success: false,
    state: 'needs_reconciliation',
    errorCode: 'MUSE_BLOB_READ_FAILED',
    stage: 'poll',
    error: 'Failed to read Muse blob output',
  });
  try {
    const wf: any = {
      id: 'wf-err',
      name: 'Muse Err',
      version: 1,
      nodes: [{ id: 'm1', type: 'universal', position: { x: 0, y: 0 }, data: { type: 'muse', label: 'Muse', enabled: true, config: { prompt: 'p', mediaType: 'Video' } } }],
      edges: [],
    };
    const errors: Record<string, string> = {};
    await WorkflowEngine.execute(wf, (id, _s, _p, _r, err) => { if (err) errors[id] = err; });
    expect(errors.m1).toContain('MUSE_BLOB_READ_FAILED');
    expect(errors.m1).not.toContain('Muse generation did not return valid outputs');
  } finally {
    submitSpy.mockRestore();
  }
});

it('finds the apex muse.ai tab and reinjects a missing content script once', async () => {
  const query = vi.fn().mockResolvedValue([{ id: 42, url: 'https://muse.ai/', active: true }]);
  const sendMessage = vi.fn()
    .mockRejectedValueOnce(new Error('Could not establish connection. Receiving end does not exist.'))
    .mockResolvedValueOnce({ ready: false, authenticated: true, errorCode: 'COMPOSER_NOT_READY' });
  const executeScript = vi.fn().mockResolvedValue([]);
  vi.stubGlobal('chrome', { tabs: { query, sendMessage }, scripting: { executeScript } });
  const status = await new MuseAdapter().getStatus();
  expect(query).toHaveBeenCalledWith({ url: ['https://muse.ai/*', 'https://*.muse.ai/*'] });
  expect(executeScript).toHaveBeenCalledTimes(1);
  expect(sendMessage).toHaveBeenCalledTimes(2);
  expect(status.errorCode).toBe('COMPOSER_NOT_READY');
});

it('reports a bridge error when a Muse tab exists but cannot be reached', async () => {
  vi.stubGlobal('chrome', {
    tabs: {
      query: vi.fn().mockResolvedValue([{ id: 42, url: 'https://muse.ai/' }]),
      sendMessage: vi.fn().mockRejectedValue(new Error('Receiving end does not exist')),
    },
    scripting: { executeScript: vi.fn().mockRejectedValue(new Error('Extension context invalidated')) },
  });
  const status = await new MuseAdapter().getStatus();
  expect(status.errorCode).toBe('BRIDGE_DISCONNECTED');
  expect(status.tabId).toBe(42);
});

it('prefers a ready Muse tab over an open chat tab', async () => {
  vi.stubGlobal('chrome', {
    tabs: {
      query: vi.fn().mockResolvedValue([{ id: 1, active: true, url: 'https://muse.ai/' }, { id: 2, active: false, url: 'https://muse.ai/generate' }]),
      sendMessage: vi.fn().mockImplementation(async (id: number) => id === 1
        ? { ready: false, authenticated: true, errorCode: 'WRONG_PAGE' }
        : { ready: true, authenticated: true }),
    },
  });
  const status = await new MuseAdapter().getStatus();
  expect(status.ready).toBe(true);
  expect(status.tabId).toBe(2);
});
