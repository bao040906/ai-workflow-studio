(() => {
  const previous=globalThis.__aiwsCanvasContent;
  if(previous?.version===143&&previous?.runtime===chrome.runtime&&!!chrome.runtime.id)return;
  if(previous?.listener)window.removeEventListener('message',previous.listener);
  const origin = location.origin;
  if (![
    "https://ai-workflow-studio-canvas.ngocjbaor-1619.chatgpt.site/canvas",
    "https://ai-workflow-studio-canvas.ngocjbaor-1619.chatgpt.site/canvas.html",
    "http://127.0.0.1:5174/canvas",
    "http://127.0.0.1:5174/canvas.html"
  ].includes(location.origin + location.pathname)) return;

  const actions = new Set(["A2_AGENT_EDITOR_FOLDER","A2_AGENT_EDITOR_IMAGE","A2_AGENT_EDITOR_LIST","A2_AGENT_EDITOR_START","A2_AGENT_EDITOR_STATE","A2_AGENT_EDITOR_STOP","A1_AGENT_RECONCILE_FILE","A1_AGENT_EXISTING_LIST","A1_AGENT_EXISTING_SAVE","A1_AGENT_FETCH","A1_AGENT_FOLDER","A1_AGENT_STATE","A1_AGENT_DRAFT","A1_AGENT_START","A1_AGENT_STOP","A1_AGENT_PAUSE","A1_AGENT_RESUME","A2_AGENT_LIST","A2_AGENT_DECIDE","A2_AGENT_EXPORT","A2_AGENT_FINALIZE","FLOW_BRIDGE_PING", "FLOW_WEB_STATUS", "FLOW_WEB_SUBMIT", "FLOW_WEB_POLL", "FLOW_WEB_MEDIA", "MUSE_WEB_STATUS", "MUSE_WEB_SUBMIT", "MUSE_WEB_POLL"]);

  function sendToExtension(message, allowRetry = true) {
    try {
      if (!chrome?.runtime?.id) {
        window.removeEventListener("message",listener);
        window.postMessage({
          source: "AIWS_EXTENSION_RESPONSE",
          requestId: message.requestId,
          error: "FLOW_EXTENSION_CONTEXT_INVALIDATED: Extension was reloaded. Reload Canvas tab to reconnect."
        }, origin);
        return;
      }
      chrome.runtime.sendMessage({
        action: "AIWS_CANVAS_BRIDGE",
        payload: { bridgeAction: message.action, payload: message.payload }
      }, response => {
        const error = chrome.runtime.lastError;
        if (
          error &&
          allowRetry &&
          /Receiving end does not exist|Could not establish connection/i.test(error.message || "")
        ) {
          setTimeout(() => sendToExtension(message, false), 150);
          return;
        }
        window.postMessage({
          source: "AIWS_EXTENSION_RESPONSE",
          requestId: message.requestId,
          response,
          error: error?.message
        }, origin);
      });
    } catch (error) {
      if(!chrome?.runtime?.id)window.removeEventListener("message",listener);
      const msg = error?.message || "FLOW_EXTENSION_MESSAGE_FAILED";
      const normalized = /Extension context invalidated/i.test(msg)
        ? "FLOW_EXTENSION_CONTEXT_INVALIDATED: Extension was reloaded. Reload Canvas tab to reconnect."
        : msg;
      window.postMessage({
        source: "AIWS_EXTENSION_RESPONSE",
        requestId: message.requestId,
        error: normalized
      }, origin);
    }
  }

  const listener = event => {
    if (event.source !== window || event.origin !== origin) return;
    const message = event.data;
    if (message?.source !== "AIWS_CANVAS_REQUEST" || typeof message.requestId !== "string") return;
    if (!actions.has(message.action)) {
      window.postMessage({ source: "AIWS_EXTENSION_RESPONSE", requestId: message.requestId, error: "FLOW_WEB_ACTION_REJECTED" }, origin);
      return;
    }
    sendToExtension(message, true);
  };
  window.addEventListener("message",listener);
  globalThis.__aiwsCanvasContent={version:143,runtime:chrome.runtime,listener};

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender?.id !== chrome.runtime.id || message?.action !== "AIWS_CANVAS_AUTOMATION") return false;
    const payload = message.payload || {};
    const requestId = `a1-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const timeoutMs = payload.operation === "addProductWorkflow" ? 60000 : 30000;
    const timer = setTimeout(() => {
      window.removeEventListener("message", onResponse);
      sendResponse({ success: false, error: "A1_CANVAS_AUTOMATION_TIMEOUT" });
    }, timeoutMs);
    const onResponse = event => {
      if (event.source !== window || event.origin !== origin) return;
      const response = event.data;
      if (response?.source !== "AIWS_CANVAS_AUTOMATION_RESPONSE" || response.requestId !== requestId) return;
      clearTimeout(timer);
      window.removeEventListener("message", onResponse);
      sendResponse(response.error
        ? { success: false, error: String(response.error).slice(0, 500) }
        : { success: true, result: response.result });
    };
    window.addEventListener("message", onResponse);
    window.postMessage({
      source: "AIWS_CANVAS_AUTOMATION_REQUEST",
      requestId,
      operation: payload.operation,
      payload: payload.payload,
    }, origin);
    return true;
  });
})();
