(() => {
  const BRIDGE_VERSION = "1.6.143";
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
    const timeoutMs = /^A2_AGENT_/.test(action) ? 1000000 : /^A1_AGENT_/.test(action) ? 240000 : action === "FLOW_WEB_SUBMIT" ? 720000 : action === "FLOW_WEB_POLL" ? 90000 : 30000;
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
        return [{ id: resolvedId, active: true, url: "https://flow.google.com/" }];
      }
      return existingTabs?.query ? existingTabs.query(queryInfo) : [];
    },
    async sendMessage(tabId, message) {
      const action = message?.action;
      if (action === "POLL_FLOW_RESULT") {
        const handle = message?.payload?.handle || message?.payload;
        return callExtension("FLOW_WEB_POLL", handle);
      }
      if (tabId !== virtualFlowTabId && typeof tabId !== "number") {
        if (existingTabs?.sendMessage) return existingTabs.sendMessage(tabId, message);
        throw new Error("EXTENSION_TAB_BRIDGE_UNAVAILABLE");
      }
      if (action === "CHECK_STATUS") {
        const status = await callExtension("FLOW_WEB_STATUS");
        return status?.ready && status?.authenticated
          ? {
              projectId: "connected",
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

  window.aiwsAgent = { request: callExtension };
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

  const automationOperations = new Set(["validateProductTemplate", "addProductWorkflow", "startProductBatch", "getA1ProductBranches"]);
  const waitForCanvasApi = async () => {
    const deadline = Date.now() + 30000;
    while (!window.aiwsCanvas && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (!window.aiwsCanvas) throw new Error("A1_CANVAS_API_NOT_READY");
    return window.aiwsCanvas;
  };
  window.addEventListener("message", async event => {
    if (event.source !== window || event.origin !== targetOrigin) return;
    const message = event.data;
    if (message?.source !== "AIWS_CANVAS_AUTOMATION_REQUEST" || typeof message.requestId !== "string") return;
    try {
      if (!automationOperations.has(message.operation)) throw new Error("A1_CANVAS_ACTION_REJECTED");
      const api = await waitForCanvasApi();
      let result;
      if (message.operation === "validateProductTemplate") {
        if (!message.payload || !["flow", "muse"].includes(message.payload.provider)) {
          throw new Error("A1_CANVAS_PROVIDER_INVALID");
        }
        result = api.validateProductTemplate(message.payload.provider);
      } else if (message.operation === "getA1ProductBranches") {
        result = api.getA1ProductBranches();
      } else if (message.operation === "addProductWorkflow") {
        if (!message.payload || typeof message.payload !== "object" || typeof message.payload.imageDataUrl !== "string") {
          throw new Error("A1_CANVAS_PRODUCT_INVALID");
        }
        result = await api.addProductWorkflow(message.payload);
      } else {
        if (!Array.isArray(message.payload?.nodeIds) || !message.payload.nodeIds.every(id => typeof id === "string")) {
          throw new Error("A1_CANVAS_NODE_LIST_INVALID");
        }
        result = await api.startProductBatch(message.payload.nodeIds);
      }
      window.postMessage({ source: "AIWS_CANVAS_AUTOMATION_RESPONSE", requestId: message.requestId, result }, targetOrigin);
    } catch (error) {
      window.postMessage({
        source: "AIWS_CANVAS_AUTOMATION_RESPONSE",
        requestId: message.requestId,
        error: String(error?.message || error).slice(0, 500),
      }, targetOrigin);
    }
  });
})();
