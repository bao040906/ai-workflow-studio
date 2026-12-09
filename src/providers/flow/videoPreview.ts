/** Read only the tracked generation, without opening Flow's Download menu. */
export async function readFlowVideoPreviewInPage(token: string) {
  if (location.hostname !== 'flow.google.com') throw Error('FLOW_WRONG_ORIGIN');
  const tile = Array.from(document.querySelectorAll<HTMLElement>('flow-grid-tile-container'))
    .find(element => element.getAttribute('data-aiws-export') === token);
  if (!tile || tile.querySelector('flow-pending-tile')) throw Error('FLOW_VIDEO_NOT_READY');
  const before = new Set(Array.from(document.querySelectorAll<HTMLVideoElement>('video')).map(v => v.currentSrc || v.src));
  for (const target of [tile, tile.querySelector('flow-video-tile'), tile.querySelector('flow-video-tile .container')]) {
    target?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    target?.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true }));
  }
  let opened = false;
  for (let attempt = 0; attempt < 80; attempt++) {
    const local = tile.querySelector<HTMLVideoElement>('video');
    const dialogs = Array.from(document.querySelectorAll<HTMLVideoElement>('[role="dialog"] video'))
      .filter(video => !!(video.currentSrc || video.src) && !before.has(video.currentSrc || video.src));
    const video = local || (opened && dialogs.length === 1 ? dialogs[0] : null);
    const url = video?.currentSrc || video?.src || video?.querySelector('source')?.src;
    if (url) {
      const parsed = new URL(url, location.href);
      const allowed = parsed.protocol === 'blob:' ? url.startsWith('blob:https://flow.google.com/') :
        parsed.protocol === 'https:' && /(^|\.)(flow\.google\.com|googleusercontent\.com|googleapis\.com)$/.test(parsed.hostname);
      if (!allowed) throw Error('FLOW_VIDEO_PREVIEW_INVALID_URL');
      let response: Response;
      try {
        response = await fetch(url, { credentials: parsed.origin === location.origin ? 'include' : 'omit' });
        if (!response.ok && parsed.protocol === 'https:') {
          response = await fetch(url, { credentials: parsed.origin === location.origin ? 'include' : 'omit', headers: {Range:'bytes=0-'} });
        }
      } catch (error: any) {
        if (parsed.protocol !== 'https:') throw error;
        return {sourceUrl:url,readError:'FLOW_VIDEO_PAGE_FETCH_FAILED: '+String(error?.message||error)};
      }
      if (!response.ok) return {sourceUrl:url,readError:'FLOW_VIDEO_PAGE_HTTP_'+response.status};
      const range = response.headers?.get('content-range')?.match(/^bytes\s+(\d+)-(\d+)\/(\d+)$/i);
      if (response.status===206 && (!range || Number(range[1])!==0 || Number(range[2])+1!==Number(range[3]))) {
        return {sourceUrl:url,readError:'FLOW_VIDEO_PAGE_PARTIAL_RESPONSE'};
      }
      const blob = await response.blob();
      if (parsed.protocol==='https:' && !blob.type.startsWith('video/')) return {sourceUrl:url,readError:'FLOW_VIDEO_PAGE_MIME_'+blob.type};
      if (!blob.size || blob.size > 50 * 1024 * 1024 || !blob.type.startsWith('video/')) throw Error('FLOW_VIDEO_PREVIEW_INVALID_BYTES');
      const bytes = new Uint8Array(await blob.arrayBuffer()); let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return { dataUrl: `data:${blob.type};base64,${btoa(binary)}`, mimeType: blob.type };
    }
    if (!opened && attempt >= 4) {
      const thumbnail = tile.querySelector<HTMLElement>('flow-video-tile img.thumbnail');
      if (thumbnail) { thumbnail.click(); opened = true; }
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw Error('FLOW_VIDEO_PREVIEW_NOT_AVAILABLE: Không đọc được video của node từ Flow; không tải hoặc gửi lại câu lệnh.');
}
