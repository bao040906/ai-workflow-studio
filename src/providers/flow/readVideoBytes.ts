/** Worker fallback for authenticated Flow video URLs. No browser download/file. */
export async function readFlowVideoBytes(url: string) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.origin !== 'https://flow.google.com' || !parsed.pathname.startsWith('/asb/')) {
    throw Error('FLOW_VIDEO_PREVIEW_INVALID_URL');
  }
  const limit=50*1024*1024;
  const parts: Uint8Array[]=[];
  let offset=0, total: number | undefined, mimeType='';
  while (total===undefined || offset<total) {
    const response=await fetch(url,{credentials:'include',headers:{Range:`bytes=${offset}-`}});
    if (!response.ok) throw Error('FLOW_VIDEO_EXTENSION_HTTP_'+response.status);
    const type=(response.headers.get('content-type')||'').split(';')[0].trim();
    if (!mimeType) mimeType=type;
    const bytes=new Uint8Array(await response.arrayBuffer());
    if (!bytes.length || offset+bytes.length>limit) throw Error('FLOW_VIDEO_PREVIEW_INVALID_SIZE');
    if (response.status===206) {
      const range=response.headers.get('content-range')?.match(/^bytes\s+(\d+)-(\d+)\/(\d+)$/i);
      if (!range || Number(range[1])!==offset || Number(range[2])-offset+1!==bytes.length || Number(range[3])>limit || (total!==undefined && total!==Number(range[3]))) {
        throw Error('FLOW_VIDEO_PREVIEW_INVALID_RANGE');
      }
      total=Number(range[3]);
      if (Number(range[2])>=total) throw Error('FLOW_VIDEO_PREVIEW_INVALID_RANGE');
    } else {
      if(offset) throw Error('FLOW_VIDEO_PREVIEW_RANGE_IGNORED');
      total=bytes.length;
    }
    parts.push(bytes); offset+=bytes.length;
  }
  const header=parts[0];
  const mp4=header.length>=12&&String.fromCharCode(...header.subarray(4,8))==='ftyp';
  if(!mimeType.startsWith('video/')&&!mp4) throw Error('FLOW_VIDEO_PREVIEW_INVALID_BYTES');
  if(mp4) mimeType='video/mp4';
  let binary='';
  for(const bytes of parts) for(let i=0;i<bytes.length;i+=0x8000) binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000));
  return {dataUrl:`data:${mimeType};base64,${btoa(binary)}`,mimeType};
}
