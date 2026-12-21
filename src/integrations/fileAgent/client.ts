export async function requestAgent(action: string, payload: any = {}): Promise<any> {
  let response: any;
  const bridge = (window as any).aiwsAgent;
  if (bridge?.request) response = await bridge.request(action,payload);
  else if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) response = await chrome.runtime.sendMessage({action,payload});
  else throw Error('Cập nhật extension và tải lại Canvas để kết nối Agent.');
  if (!response?.success) throw Error(response?.error || 'Agent chưa kết nối được extension.');
  return response;
}

async function loopbackPermissionState(): Promise<'granted' | 'prompt' | 'denied' | 'unknown'> {
  try {
    const status = await navigator.permissions.query({ name: 'loopback-network' } as any);
    return status.state;
  } catch {
    return 'unknown';
  }
}

/** Start the native folder-picker request in the extension page's click handler. */
export async function requestAgentFolder(token: string): Promise<any> {
  const normalizedToken = token.trim();
  if (!normalizedToken) throw Error('Nhập và lưu khóa bridge trong Settings extension trước.');

  let response: Response;
  try {
    response = await fetch('http://127.0.0.1:8765/file-agent/choose-directory', {
      method: 'POST',
      mode: 'cors',
      credentials: 'omit',
      headers: { Authorization: 'Bearer ' + normalizedToken, 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(190000),
      targetAddressSpace: 'loopback',
    } as RequestInit & { targetAddressSpace: 'loopback' });
  } catch (cause: any) {
    const state = await loopbackPermissionState();
    const message = state === 'denied'
      ? 'Trình duyệt đang chặn mạng cục bộ. Mở chrome://settings/content/localNetworkAccess và cho phép Loopback network cho AI Workflow Studio.'
      : state === 'prompt'
        ? 'Trình duyệt chưa cấp quyền mạng cục bộ. Bấm lại nút chọn thư mục để hiện yêu cầu quyền; nếu không hiện, mở chrome://settings/content/localNetworkAccess và cho phép Loopback network.'
        : state === 'granted'
          ? 'Đã cấp quyền loopback nhưng không gọi được bridge. Mở http://127.0.0.1:8765/ để kiểm tra bridge đang chạy.'
          : 'Không gọi được bridge tại 127.0.0.1:8765. Kiểm tra bridge và quyền Loopback network trong cài đặt trình duyệt.';
    const detail = String(cause?.name || 'NetworkError') + ': ' + String(cause?.message || 'Request failed');
    throw Error(message + ' (' + detail.replace(/[\r\n]/g, ' ').slice(0, 160) + ')');
  }

  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.success) throw Error(body.errorCode || 'FILE_AGENT_BRIDGE_REQUEST_FAILED');
  return body.result;
}