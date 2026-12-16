
export function mediaPreviewInfo(result:any,config:any={}){
 const value=Array.isArray(result)?result[0]:result;
 const url=typeof value==='string'?value:value?.outputUrl||value?.url||value?.output?.url;
 const mimeType=value?.mimeType||'';
 return {url:url||'',handle:value?.executionHandle,isVideo:mimeType.startsWith('video/')||config.mediaType==='Video'||/\.(mp4|webm)(\?|$)|^data:video/.test(url||'')};
}
export function readFlowPreview(url:string,handle:any):Promise<string>{
 return new Promise((resolve,reject)=>{
  const requestId='preview-'+Date.now()+'-'+Math.random();
  const cleanup=()=>{clearTimeout(timer);window.removeEventListener('message',receive);};
  const receive=(event:MessageEvent)=>{
   if(event.source!==window||event.origin!==location.origin||event.data?.source!=='AIWS_EXTENSION_RESPONSE'||event.data.requestId!==requestId)return;
   cleanup();const response=event.data.response;
   if(response?.dataUrl)resolve(response.dataUrl);else reject(Error(event.data.error||response?.error||'FLOW_PREVIEW_UNAVAILABLE'));
  };
  const timer=setTimeout(()=>{cleanup();reject(Error('FLOW_PREVIEW_TIMEOUT'));},30000);
  window.addEventListener('message',receive);
  window.postMessage({source:'AIWS_CANVAS_REQUEST',requestId,action:'FLOW_WEB_MEDIA',payload:{url,tabId:handle.tabId,projectId:handle.projectId}},location.origin);
 });
}
