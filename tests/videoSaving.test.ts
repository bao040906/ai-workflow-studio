// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { saveNodeVideo, videoSaveTarget } from '../src/workflows/videoSaving';
import { readFlowVideoPreviewInPage } from '../src/providers/flow/videoPreview';

afterEach(() => { vi.unstubAllGlobals(); document.body.innerHTML = ''; });
it('does not request a folder or fetch a file when save is off or unset', async () => {
  vi.stubGlobal('indexedDB', undefined);
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  expect(await videoSaveTarget({}, 'Video')).toBeNull();
  expect(await videoSaveTarget({ autoDownload: false }, 'Video')).toBeNull();
  await saveNodeVideo(null, 'https://example.com/video.mp4', 'video');
  expect(fetcher).not.toHaveBeenCalled();
});
it('ignores an old save flag on image nodes', async () => {
  expect(await videoSaveTarget({ autoDownload: true }, 'Image')).toBeNull();
});
it('requires a chosen folder before generating a saved video', async () => {
  await expect(videoSaveTarget({ autoDownload: true }, 'Video')).rejects.toThrow('Chọn thư mục');
});
it('writes the finished video into the selected directory without a download dialog', async () => {
  const blob = new Blob(['video'], { type: 'video/mp4' });
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, blob: async () => blob }));
  const writer = { write: vi.fn(), close: vi.fn(), abort: vi.fn() };
  const folder = { getFileHandle: vi.fn().mockResolvedValue({ createWritable: async () => writer }) };
  await saveNodeVideo(folder, 'data:video/mp4;base64,dmlkZW8=', 'Flow_test');
  expect(folder.getFileHandle).toHaveBeenCalledWith('Flow_test.mp4', { create: true });
  expect(writer.write).toHaveBeenCalledWith(blob);
  expect(writer.close).toHaveBeenCalledTimes(1);
});
it('does not write HTML returned in place of video', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(['login'], { type: 'text/html' }) }));
  const folder = { getFileHandle: vi.fn() };
  await expect(saveNodeVideo(folder, 'https://example.com/login', 'video')).rejects.toThrow('không hợp lệ');
  expect(folder.getFileHandle).not.toHaveBeenCalled();
});
it('retrieves bytes only from the tracked Flow video without using downloads', async () => {
  window.location.href = 'https://flow.google.com/project/p';
  document.body.innerHTML = '<flow-grid-tile-container data-aiws-export="snap_test"><video src="blob:https://flow.google.com/generated"></video></flow-grid-tile-container><video src="https://example.com/unrelated.mp4"></video>';
  const fetcher = vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(['abc'], { type: 'video/mp4' }) });
  vi.stubGlobal('fetch', fetcher);
  const downloads = vi.fn(); vi.stubGlobal('chrome', { downloads: { download: downloads } });
  const output = await readFlowVideoPreviewInPage('snap_test');
  expect(output.dataUrl).toBe('data:video/mp4;base64,YWJj');
  expect(fetcher.mock.calls[0][0]).toBe('blob:https://flow.google.com/generated');
  expect(downloads).not.toHaveBeenCalled();
});
it('does not read another generation when the tracked tile is missing', async () => {
  window.location.href = 'https://flow.google.com/project/p';
  document.body.innerHTML = '<video src="blob:https://flow.google.com/old"></video>';
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  await expect(readFlowVideoPreviewInPage('missing')).rejects.toThrow('FLOW_VIDEO_NOT_READY');
  expect(fetcher).not.toHaveBeenCalled();
});
