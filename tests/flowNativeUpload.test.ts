import { afterEach, expect, it, vi } from 'vitest';
import { activateNativeFlowUpload } from '../src/providers/flow/nativeUpload';

const url = 'https://flow.google.com/project/p';

afterEach(() => vi.unstubAllGlobals());

it('requires debugger permission before attaching to a Flow tab', async () => {
  const attach = vi.fn();
  vi.stubGlobal('chrome', {
    permissions: { contains: vi.fn(async () => false) },
    debugger: { attach },
  });

  await expect(activateNativeFlowUpload(3, url)).rejects.toThrow('FLOW_NATIVE_PERMISSION_REQUIRED');
  expect(attach).not.toHaveBeenCalled();
});

it('rejects a different project tab before attaching', async () => {
  const attach = vi.fn();
  vi.stubGlobal('chrome', {
    permissions: { contains: vi.fn(async () => true) },
    tabs: { get: vi.fn(async () => ({ url: 'https://flow.google.com/project/other' })) },
    debugger: { attach },
  });

  await expect(activateNativeFlowUpload(3, url)).rejects.toThrow('FLOW_PROJECT_CHANGED: before attach');
  expect(attach).not.toHaveBeenCalled();
});

it('uses one trusted pointer click on the verified upload control and detaches its own debugger', async () => {
  const attach = vi.fn(async () => undefined);
  const detach = vi.fn(async () => undefined);
  const sendCommand = vi.fn(async () => undefined);
  const executeScript = vi.fn(async () => [{ result: { x: 120, y: 48, projectPath: '/project/p' } }]);
  vi.stubGlobal('chrome', {
    permissions: { contains: vi.fn(async () => true) },
    tabs: { get: vi.fn(async () => ({ url })) },
    scripting: { executeScript },
    debugger: { attach, detach, sendCommand },
  });

  await expect(activateNativeFlowUpload(3, url)).resolves.toEqual({ attempted: true });
  expect(attach).toHaveBeenCalledWith({ tabId: 3 }, '1.3');
  expect(sendCommand.mock.calls.map((call: any) => call[1])).toEqual([
    'Input.dispatchMouseEvent', 'Input.dispatchMouseEvent', 'Input.dispatchMouseEvent',
  ]);
  expect(sendCommand.mock.calls.map((call: any) => call[2].type)).toEqual(['mouseMoved', 'mousePressed', 'mouseReleased']);
  expect(sendCommand.mock.calls.map((call: any) => [call[2].x, call[2].y])).toEqual([[120, 48], [120, 48], [120, 48]]);
  expect(executeScript).toHaveBeenCalledTimes(2);
  expect(detach).toHaveBeenCalledTimes(1);
});

it('does not detach a debugger session it failed to attach', async () => {
  const detach = vi.fn();
  vi.stubGlobal('chrome', {
    permissions: { contains: vi.fn(async () => true) },
    tabs: { get: vi.fn(async () => ({ url })) },
    scripting: { executeScript: vi.fn(async () => [{ result: { x: 120, y: 48, projectPath: '/project/p' } }]) },
    debugger: { attach: vi.fn(async () => { throw Error('Another debugger attached'); }), detach },
  });

  await expect(activateNativeFlowUpload(3, url)).rejects.toThrow('Another debugger attached');
  expect(detach).not.toHaveBeenCalled();
});
