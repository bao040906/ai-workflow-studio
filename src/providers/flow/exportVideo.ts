/** Executes only against the one generation tile marked by the content driver.
 * Generation settings stay untouched; 1080p is selected only from the tile's
 * post-generation Download menu (Flow upscales at export time).
 */
export async function exportFlowVideoInPage(token:string,nativeChoice=false,original=false){
 if(location.hostname!=='flow.google.com')throw Error('FLOW_WRONG_ORIGIN');
 const tile=Array.from(document.querySelectorAll<HTMLElement>('flow-grid-tile-container')).find(e=>e.getAttribute('data-aiws-export')===token);
 const thumbnail=tile?.querySelector<HTMLImageElement>('flow-video-tile img.thumbnail');
 if(!tile||tile.querySelector('flow-pending-tile')||!thumbnail?.complete||!thumbnail.naturalWidth||/\d+%/.test(tile.textContent||''))throw Error('FLOW_VIDEO_NOT_READY');
 const find=(names:string[],root:ParentNode=document)=>Array.from(root.querySelectorAll<HTMLButtonElement>('button,[role=menuitem]')).find(e=>names.includes((e.getAttribute('aria-label')||e.textContent||'').trim().replace(/\s+/g,' ')));
 const wait=async(read:()=>HTMLElement|undefined)=>{for(let n=0;n<100;n++){const el=read();if(el)return el;await new Promise(r=>setTimeout(r,100));}throw Error('FLOW_EXPORT_CONTROL_TIMEOUT');};
 const more=find(['Tuỳ chọn khác','Tùy chọn khác','More options'],tile);if(!more)throw Error('FLOW_EXPORT_MENU_MISSING');more.click();
 (await wait(()=>Array.from(document.querySelectorAll<HTMLElement>('[role=menuitem]')).find(e=>/^(download)?\s*(Tải xuống|Download)$/i.test((e.textContent||'').trim())))).click();
 if(original){
   const option=await wait(()=>Array.from(document.querySelectorAll<HTMLElement>('[role=menuitem]')).find(e=>/Kích thước gốc|Original size/i.test((e.textContent||'').normalize('NFC'))));
   if(option.getAttribute('aria-disabled')==='true'||(option as HTMLButtonElement).disabled)throw Error('FLOW_ORIGINAL_UNAVAILABLE');
   option.click();return {attempted:true,requestedResolution:'original'};
 }
 const quality=await wait(()=>Array.from(document.querySelectorAll<HTMLElement>('[role=menuitem]')).find(e=>/^1080p/.test((e.textContent||'').trim())));
 if(quality.getAttribute('aria-disabled')==='true'||(quality as HTMLButtonElement).disabled)throw Error('FLOW_1080P_UNAVAILABLE');
 // Keep the stable execution token on the generation tile only. Flow rerenders
 // menu items while the menu opens, which can discard attributes added to its
 // React-owned 1080p item before the native click resolves it.
 if(nativeChoice){return {attempted:false,nativeChoiceReady:true,requestedResolution:'1080p'};}
 quality.click();
 return {attempted:true,requestedResolution:'1080p'};
}

/** Observe real Chrome download lifecycle. No result until nonempty file completes. */
export async function observeFlowExport(_tabId:number,title:string,activate:()=>Promise<unknown>,timeoutMs=300000,resolution='1080p'){
 const prefix=title.normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu,'').toLowerCase().slice(0,20);
 if(prefix.length<5)throw Error('FLOW_EXPORT_TITLE_UNSAFE');
 let id:number|undefined;
 let resolveDone:(v:any)=>void, rejectDone:(e:Error)=>void;
 const done=new Promise<any>((resolve,reject)=>{resolveDone=resolve;rejectDone=reject;});
 const inspect=async()=>{if(id===undefined)return;try{const [item]=await chrome.downloads.search({id});if(item?.state==='interrupted')throw Error('FLOW_EXPORT_INTERRUPTED: '+item.error);if(item?.state==='complete'){if(!(item.bytesReceived>0))throw Error('FLOW_EXPORT_EMPTY');resolveDone({downloadId:id,filename:item.filename,bytes:item.bytesReceived,url:item.finalUrl||item.url,resolution});}}catch(e:any){rejectDone(e);}};
 const candidates=new Set<number>();
 const choose=(item:chrome.downloads.DownloadItem)=>{const name=(item.filename||'').split(/[\\/]/).pop()!.normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu,'').toLowerCase();if(id===undefined&&name.startsWith(prefix)){id=item.id;void inspect();}};
 const created=(item:chrome.downloads.DownloadItem)=>{if(!/^blob:https:\/\/flow\.google\.com\//.test(item.url)&&!item.url.startsWith('https://flow.google.com/'))return;candidates.add(item.id);choose(item);};
 const changed=(delta:chrome.downloads.DownloadDelta)=>{if(delta.id===id)void inspect();else if(id===undefined&&candidates.has(delta.id))void chrome.downloads.search({id:delta.id}).then(items=>{if(items[0])choose(items[0]);}).catch(rejectDone);};
 chrome.downloads.onCreated.addListener(created);chrome.downloads.onChanged.addListener(changed);
 const timer=setTimeout(()=>rejectDone(Error('FLOW_EXPORT_TIMEOUT: inspect downloads before retrying')),timeoutMs);
 // Upscaling may take longer than the worker idle interval. Poll downloads through
 // the extension API while waiting; also recovers a missed onCreated event.
 const startedAfter=new Date().toISOString();
 const poll=setInterval(()=>{void chrome.downloads.search({startedAfter,limit:20}).then(items=>{for(const item of items)created(item);return inspect();}).catch(rejectDone);},15000);
 try{await activate();return await done;}finally{clearTimeout(timer);clearInterval(poll);chrome.downloads.onCreated.removeListener(created);chrome.downloads.onChanged.removeListener(changed);}
}

let namedExportBusy=false;
/** Assign a bridge-safe local filename to the one observed Flow UI export. */
export async function observeNamedFlowExport(tabId:number,title:string,activate:()=>Promise<unknown>){
 if(namedExportBusy)throw Error('FLOW_EXPORT_BUSY');
 const prefix=title.normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu,'').toLowerCase().slice(0,20);
 if(prefix.length<5)throw Error('FLOW_EXPORT_TITLE_UNSAFE');
 namedExportBusy=true;
 const filename='file-agent_generated_'+crypto.randomUUID().replaceAll('-','')+'.mp4';
 let claimed=false;
 const rename=(item:chrome.downloads.DownloadItem,suggest:(options?:chrome.downloads.DownloadFilenameSuggestion)=>void)=>{
  const name=item.filename.split(/[\\/]/).pop()!.normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu,'').toLowerCase();
  if(!claimed&&(item.url.startsWith('blob:https://flow.google.com/')||item.url.startsWith('https://flow.google.com/'))&&name.startsWith(prefix)){
   claimed=true;suggest({filename:'AI-Workflow-Studio/'+filename,conflictAction:'uniquify'});
  }else suggest();
 };
 chrome.downloads.onDeterminingFilename.addListener(rename);
 try{return await observeFlowExport(tabId,filename,activate,180000,'original');}
 finally{chrome.downloads.onDeterminingFilename.removeListener(rename);namedExportBusy=false;}
}