/** Downloads are successful only after Chrome reports completion. */
export async function downloadVerifiedVideo(url:string, filename:string):Promise<{downloadId:number;filename:string;bytes:number}> {
 if(!/^https?:|^blob:|^data:(?:video|image)\//.test(url))throw Error('INVALID_VIDEO_DOWNLOAD_URL');
 const safeName=filename.replace(/[^a-zA-Z0-9_.-]/g,'_');
 const id=await chrome.downloads.download({url,filename:'AI-Workflow-Studio/'+safeName,saveAs:false});
 const deadline=Date.now()+120000;
 while(Date.now()<deadline){
  const [item]=await chrome.downloads.search({id});
  if(item?.state==='interrupted')throw Error('VIDEO_DOWNLOAD_INTERRUPTED: '+(item.error||'unknown'));
  if(item?.state==='complete'){
   if(!(item.bytesReceived>0))throw Error('VIDEO_DOWNLOAD_EMPTY');
   return {downloadId:id,filename:item.filename,bytes:item.bytesReceived};
  }
  await new Promise(resolve=>setTimeout(resolve,500));
 }
 throw Error('VIDEO_DOWNLOAD_TIMEOUT: inspect Chrome downloads; do not automatically retry');
}
