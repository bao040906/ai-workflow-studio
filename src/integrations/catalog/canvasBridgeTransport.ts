const MISSING_RECEIVER = /receiving end does not exist|could not establish connection/i;

/** Reconnect once when an already-open Canvas tab missed extension content-script injection. */
export async function sendWithCanvasBridgeRecovery<T>(
  send: () => Promise<T>,
  reconnect: () => Promise<void>,
): Promise<T> {
  try {
    return await send();
  } catch (error: any) {
    const message = String(error?.message || error);
    if (!MISSING_RECEIVER.test(message)) throw error;
    await reconnect();
    return send();
  }
}
