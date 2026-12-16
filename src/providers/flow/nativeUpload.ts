import { getFlowUploadControlPointInPage } from './mediaTransport';

/** Open Flow's lazy upload input with a trusted pointer event on its exact tab. */
export async function activateNativeFlowUpload(tabId: number, expectedUrl: string): Promise<{ attempted: true }> {
  const expected = new URL(expectedUrl);
  if (expected.origin !== 'https://flow.google.com' || !/^\/project\/[\w-]+$/.test(expected.pathname)) {
    throw Error('FLOW_UPLOAD_INVALID_PROJECT');
  }
  if (!await chrome.permissions.contains({ permissions: ['debugger'] })) throw Error('FLOW_NATIVE_PERMISSION_REQUIRED');

  const assertProject = async (stage: string) => {
    const tab = await chrome.tabs.get(tabId);
    if (!tab.url || new URL(tab.url).origin !== expected.origin || new URL(tab.url).pathname !== expected.pathname) {
      throw Error(`FLOW_PROJECT_CHANGED: ${stage}; expected ${expected.pathname}; tab ${tab.url ? new URL(tab.url).pathname : 'unavailable'}`);
    }
  };
  const readPoint = async () => {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      func: getFlowUploadControlPointInPage,
    });
    const point = result?.result;
    if (!point || point.projectPath !== expected.pathname || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      throw Error('FLOW_UPLOAD_INVALID_CONTROL_POINT');
    }
    return point;
  };

  await assertProject('before attach');
  await readPoint(); // Confirm the exact control exists before attaching.
  const target = { tabId };
  let attached = false;
  try {
    await chrome.debugger.attach(target, '1.3');
    attached = true;
    await assertProject('after attach');
    const point = await readPoint(); // Debugger attachment can shift the viewport.
    await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
      type: 'mouseMoved', x: point.x, y: point.y, button: 'none', buttons: 0,
    });
    await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
      type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1,
    });
    await chrome.debugger.sendCommand(target, 'Input.dispatchMouseEvent', {
      type: 'mouseReleased', x: point.x, y: point.y, button: 'left', buttons: 0, clickCount: 1,
    });
    return { attempted: true };
  } finally {
    if (attached) await chrome.debugger.detach(target).catch((error) => {
      console.warn('[AI Workflow Studio] Flow upload debugger detach failed', error?.message || error);
    });
  }
}
