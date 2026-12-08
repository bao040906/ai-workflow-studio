(() => {
  const origin = location.origin;
  if (![
    "https://ai-workflow-studio-canvas.ngocjbaor-1619.chatgpt.site/canvas",
    "https://ai-workflow-studio-canvas.ngocjbaor-1619.chatgpt.site/canvas.html",
    "http://127.0.0.1:5174/canvas",
    "http://127.0.0.1:5174/canvas.html"
  ].includes(location.origin + location.pathname)) return;

  const actions = new Set(["FLOW_BRIDGE_PING", "FLOW_WEB_STATUS", "FLOW_WEB_SUBMIT", "FLOW_WEB_POLL", "FLOW_WEB_READ_IMAGE", "MUSE_WEB_STATUS", "MUSE_WEB_SUBMIT", "MUSE_WEB_POLL"]);

  function sendToExtension(message, allowRetry = true) {
    try {
      if (!chrome?.runtime?.id) {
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

  window.addEventListener("message", event => {
    if (event.source !== window || event.origin !== origin) return;
    const message = event.data;
    if (message?.source !== "AIWS_CANVAS_REQUEST" || typeof message.requestId !== "string") return;
    if (!actions.has(message.action)) {
      window.postMessage({ source: "AIWS_EXTENSION_RESPONSE", requestId: message.requestId, error: "FLOW_WEB_ACTION_REJECTED" }, origin);
      return;
    }
    sendToExtension(message, true);
  });
})();
