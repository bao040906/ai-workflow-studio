// Directory handles stay on this browser/origin, never in exported workflows.
const database = () => new Promise<IDBDatabase>((resolve, reject) => {
  const request = indexedDB.open('aiws-video-folders', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('folders');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
async function folderRecord(key: string, value?: any): Promise<any> {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('folders', value ? 'readwrite' : 'readonly');
      const req = value ? tx.objectStore('folders').put(value, key) : tx.objectStore('folders').get(key);
      tx.oncomplete = () => resolve(value || req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}
export async function chooseVideoFolder() {
  const picker = (window as any).showDirectoryPicker;
  if (!picker) throw Error('Trình duyệt chưa hỗ trợ chọn thư mục. Hãy mở Canvas bằng Chrome.');
  const handle = await picker.call(window, { mode: 'readwrite' });
  const key = crypto.randomUUID();
  await folderRecord(key, handle);
  return { videoFolderId: key, videoFolder: handle.name };
}
export async function videoSaveTarget(config: Record<string, any>, mediaType: string) {
  if (mediaType !== 'Video' || config.autoDownload !== true) return null;
  const handle = config.videoFolderId ? await folderRecord(config.videoFolderId) : null;
  if (!handle || await handle.queryPermission({ mode: 'readwrite' }) !== 'granted') {
    throw Error('Chọn thư mục lưu video và cấp quyền ghi trước khi chạy node.');
  }
  return handle;
}
export async function saveNodeVideo(handle: any, url: string, name: string) {
  if (!handle) return;
  const response = await fetch(url);
  if (!response.ok) throw Error('Không đọc được video để lưu.');
  const blob = await response.blob();
  if (!blob.size || !blob.type.startsWith('video/')) throw Error('Video tải về không hợp lệ.');
  const file = await handle.getFileHandle(name.replace(/[^a-zA-Z0-9_.-]/g, '_') + '.mp4', { create: true });
  const writer = await file.createWritable();
  try { await writer.write(blob); await writer.close(); }
  catch (error) { await writer.abort().catch(() => {}); throw error; }
}
