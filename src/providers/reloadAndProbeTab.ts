type TabProbeOptions = {
  action: string;
  allowedUrl: RegExp;
  ready: (probe: any) => boolean;
  label: string;
  timeoutMs?: number;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Reload a provider page after the content script proved its submit was not accepted. */
export async function reloadAndProbeTab(tabId: number, options: TabProbeOptions): Promise<any> {
  if (typeof chrome === 'undefined' || !chrome.tabs?.get || !chrome.tabs?.reload || !chrome.tabs?.sendMessage) {
    throw Error(`${options.label}_RELOAD_UNAVAILABLE`);
  }
  const initial = await chrome.tabs.get(tabId);
  if (!initial?.url || !options.allowedUrl.test(initial.url)) throw Error(`${options.label}_TAB_UNAVAILABLE`);

  await chrome.tabs.reload(tabId);
  // Give Chrome time to leave the old document before probing it again.
  await sleep(600);
  const deadline = Date.now() + (options.timeoutMs ?? 45_000);
  let injected = false;
  let lastError = '';

  while (Date.now() < deadline) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab?.url || !options.allowedUrl.test(tab.url)) throw Error(`${options.label}_TAB_UNAVAILABLE`);
    if (tab.status !== 'loading') {
      try {
        const probe = await chrome.tabs.sendMessage(tabId, { action: options.action });
        if (options.ready(probe)) return probe;
        if (probe?.authenticated === false) throw Error(`${options.label}_AUTH_REQUIRED`);
      } catch (error: any) {
        lastError = String(error?.message || error);
        if (/AUTH_REQUIRED/.test(lastError)) throw error;
        if (/Receiving end does not exist|Could not establish connection/i.test(lastError) && !injected && chrome.scripting?.executeScript) {
          await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] }).catch(() => undefined);
          injected = true;
        }
      }
    }
    await sleep(350);
  }
  throw Error(`${options.label}_RELOAD_NOT_READY${lastError ? `: ${lastError}` : ''}`);
}
