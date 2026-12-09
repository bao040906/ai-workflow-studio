/** Bring only the selected provider tab forward and verify the page is visible. */
export async function activateProviderTab(tabId: number, provider: 'flow' | 'muse', expectedProjectId?: string) {
  const allowed = (url?: string) => {
    if (!url) return false;
    const parsed = new URL(url);
    return provider === 'flow'
      ? parsed.origin === 'https://flow.google.com' && (!expectedProjectId || parsed.pathname.match(/^\/(?:u\/\d+\/)?project\/([a-zA-Z0-9_-]+)(?:\/|$)/)?.[1] === expectedProjectId)
      : parsed.protocol === 'https:' && /(^|\.)muse\.ai$/.test(parsed.hostname);
  };
  const before = await chrome.tabs.get(tabId);
  if (!allowed(before.url)) throw Error('PROVIDER_TAB_CHANGED');
  await chrome.tabs.update(tabId, { active: true });
  if (before.windowId !== undefined) await chrome.windows.update(before.windowId, { focused: true });
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const tab = await chrome.tabs.get(tabId);
    if (!allowed(tab.url)) throw Error('PROVIDER_TAB_CHANGED');
    if (tab.active && tab.status !== 'loading') {
      const [state] = await chrome.scripting.executeScript({
        target: { tabId },
        func: () => ({ visible: document.visibilityState === 'visible', ready: document.readyState !== 'loading' }),
      });
      if (state?.result?.visible && state.result.ready) return;
    }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw Error('PROVIDER_TAB_NOT_VISIBLE: the provider tab could not be activated; no command was sent.');
}
