import { expect, it, vi } from 'vitest';
import { sendWithCanvasBridgeRecovery } from '../src/integrations/catalog/canvasBridgeTransport';

it('injects the Canvas bridge and retries once when the tab has no message receiver', async () => {
  let attempts = 0;
  const reconnect = vi.fn(async () => {});
  const result = await sendWithCanvasBridgeRecovery(async () => {
    attempts++;
    if (attempts === 1) throw new Error('Could not establish connection. Receiving end does not exist.');
    return { success: true };
  }, reconnect);

  expect(result).toEqual({ success: true });
  expect(attempts).toBe(2);
  expect(reconnect).toHaveBeenCalledTimes(1);
});

it('does not retry unrelated Canvas automation failures', async () => {
  const reconnect = vi.fn(async () => {});
  await expect(sendWithCanvasBridgeRecovery(
    async () => { throw new Error('A1_CANVAS_BUSY'); },
    reconnect,
  )).rejects.toThrow('A1_CANVAS_BUSY');
  expect(reconnect).not.toHaveBeenCalled();
});
