(() => {
  const BRIDGE_VERSION = "1.6.106";
  const allowedOrigins = [
    "https://ai-workflow-studio-canvas.ngocjbaor-1619.chatgpt.site",
    "http://127.0.0.1:5174"
  ];
  if (!allowedOrigins.includes(location.origin) || !["/canvas", "/canvas.html"].includes(location.pathname)) return;
  const targetOrigin = location.origin;

  const existingChrome = globalThis.chrome || {};
  const existingTabs = existingChrome.tabs;
  const virtualFlowTabId = "aiws-hosted-flow-tab";
  const pending = new Map();
  let sequence = 0;

  const callExtension = (action, payload) => new Promise((resolve, reject) => {
    const requestId = `canvas-${Date.now()}-${++sequence}`;
    const timeoutMs = action === "FLOW_WEB_SUBMIT" ? 120000 : action === "FLOW_WEB_POLL" ? 90000 : 30000;
    const timer = setTimeout(() => {
      pending.delete(requestId);
      reject(new Error(
        action === "FLOW_WEB_SUBMIT"
          ? "FLOW_BRIDGE_TIMEOUT: Canvas bridge timed out waiting for Flow submission response. Inspect Flow before retrying."
          : action === "FLOW_WEB_POLL"
          ? "FLOW_POLL_TIMEOUT: Canvas bridge timed out waiting for Flow poll response."
          : "FLOW_EXTENSION_NOT_CONNECTED: reload AI Workflow Studio and reopen Canvas."
      ));
    }, timeoutMs);
    pending.set(requestId, { resolve, reject, timer });
    window.postMessage({ source: "AIWS_CANVAS_REQUEST", requestId, action, payload }, targetOrigin);
  });

  window.addEventListener("message", event => {
    if (event.source !== window || event.origin !== targetOrigin) return;
    const message = event.data;
    if (message?.source !== "AIWS_EXTENSION_RESPONSE" || typeof message.requestId !== "string") return;
    const request = pending.get(message.requestId);
    if (!request) return;
    pending.delete(message.requestId);
    clearTimeout(request.timer);
    if (message.error) request.reject(new Error(message.error));
    else request.resolve(message.response);
  });

  const tabs = {
    __aiwsBridgeVersion: BRIDGE_VERSION,
    async query(queryInfo = {}) {
      const queryUrl = Array.isArray(queryInfo.url) ? queryInfo.url.join(" ") : String(queryInfo.url || "");
      if (queryUrl.includes("flow.google.com")) {
        const status = await callExtension("FLOW_WEB_STATUS").catch(() => null);
        const resolvedId = typeof status?.tabId === "number" ? status.tabId : virtualFlowTabId;
        return [{ id: resolvedId, active: true, url: status?.projectId ? "https://flow.google.com/project/" + encodeURIComponent(status.projectId) : "https://flow.google.com/" }];
      }
      return existingTabs?.query ? existingTabs.query(queryInfo) : [];
    },
    async sendMessage(tabId, message) {
      const action = message?.action;
      if (action === "RESET_FLOW_CONTEXT") return callExtension("FLOW_WEB_STATUS", {rebind:true});
      if (action === "POLL_FLOW_RESULT") {
        const handle = message?.payload?.handle || message?.payload;
        return callExtension("FLOW_WEB_POLL", handle);
      }
      if (action === "READ_FLOW_IMAGE") {
        return callExtension("FLOW_WEB_READ_IMAGE", message?.payload);
      }
      if (tabId !== virtualFlowTabId && typeof tabId !== "number") {
        if (existingTabs?.sendMessage) return existingTabs.sendMessage(tabId, message);
        throw new Error("EXTENSION_TAB_BRIDGE_UNAVAILABLE");
      }
      if (action === "CHECK_STATUS") {
        const status = await callExtension("FLOW_WEB_STATUS");
        return status?.ready && status?.authenticated
          ? {
              projectId: status.projectId,
              editorPresent: true,
              tabId: status.tabId,
              extensionId: status.extensionId,
              version: status.version,
            }
          : {
              projectId: null,
              editorPresent: false,
              errorCode: status?.errorCode || "FLOW_CONNECTION_NOT_READY",
              details: status?.details,
            };
      }
      if (action === "SUBMIT_FLOW_PROMPT") {
        console.info("[AIWS Bridge] Forwarding SUBMIT_FLOW_PROMPT", { origin: targetOrigin, tabId, jobId: message?.payload?.jobId, itemId: message?.payload?.itemId });
        const response = await callExtension("FLOW_WEB_SUBMIT", message.payload);
        if (response?.executionHandle) response.executionHandle.autoDownload = false;
        return response;
      }
      throw new Error("FLOW_WEB_ACTION_REJECTED");
    }
  };

  const installFacade = () => {
    const current = globalThis.chrome || {};
    if (current.tabs?.__aiwsBridgeVersion === BRIDGE_VERSION) return;
    const facade = { ...current, tabs };
    try {
      Object.defineProperty(globalThis, "chrome", { value: facade, configurable: true, writable: true });
    } catch {
      try {
        Object.assign(current, { tabs });
      } catch {
        window.__AIWS_CANVAS_BRIDGE_ERROR__ = "FLOW_RUNTIME_UNAVAILABLE";
      }
    }
    window.__AIWS_CANVAS_BRIDGE_READY__ = globalThis.chrome?.tabs?.__aiwsBridgeVersion === BRIDGE_VERSION;
    window.__AIWS_BRIDGE_VERSION__ = BRIDGE_VERSION;
  };

  installFacade();

  // Prevent legacy /assets/bridge.js from overwriting our upgraded chrome.tabs bridge
  if (typeof document !== "undefined") {
    document.addEventListener("readystatechange", installFacade);
    document.addEventListener("DOMContentLoaded", installFacade);
    if (typeof MutationObserver !== "undefined") {
      const obs = new MutationObserver(() => installFacade());
      obs.observe(document.documentElement, { childList: true, subtree: true });
      document.addEventListener("DOMContentLoaded", () => obs.disconnect(), { once: true });
    }
  }
  queueMicrotask(installFacade);
})();
