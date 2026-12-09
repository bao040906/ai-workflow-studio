/** Executes only against the one generation tile marked by the content driver.
 * Generation settings stay untouched; 1080p is selected only from the tile's
 * post-generation Download menu (Flow upscales at export time).
 */
export async function exportFlowVideoInPage(token:string,nativeChoice=false){
 if(location.hostname!=='flow.google.com')throw Error('FLOW_WRONG_ORIGIN');
 const tile=Array.from(document.querySelectorAll<HTMLElement>('flow-grid-tile-container')).find(e=>e.getAttribute('data-aiws-export')===token);
 const thumbnail=tile?.querySelector<HTMLImageElement>('flow-video-tile img.thumbnail');
 if(!tile||tile.querySelector('flow-pending-tile')||!thumbnail?.complete||!thumbnail.naturalWidth||/\d+%/.test(tile.textContent||''))throw Error('FLOW_VIDEO_NOT_READY');
 const find=(names:string[],root:ParentNode=document)=>Array.from(root.querySelectorAll<HTMLButtonElement>('button,[role=menuitem]')).find(e=>names.includes((e.getAttribute('aria-label')||e.textContent||'').trim().replace(/\s+/g,' ')));
 const wait=async(read:()=>HTMLElement|undefined)=>{for(let n=0;n<100;n++){const el=read();if(el)return el;await new Promise(r=>setTimeout(r,100));}throw Error('FLOW_EXPORT_CONTROL_TIMEOUT');};
 const more=find(['Tuỳ chọn khác','Tùy chọn khác','More options'],tile);if(!more)throw Error('FLOW_EXPORT_MENU_MISSING');more.click();
 (await wait(()=>Array.from(document.querySelectorAll<HTMLElement>('[role=menuitem]')).find(e=>/^(download)?\s*(Tải xuống|Download)$/i.test((e.textContent||'').trim())))).click();
 const quality=await wait(()=>Array.from(document.querySelectorAll<HTMLElement>('[role=menuitem]'))
   .filter(e=>/^\d{3,4}p\b/.test((e.textContent||'').trim())&&!/GIF/i.test(e.textContent||'')&&
     e.getAttribute('aria-disabled')!=='true'&&!(e as HTMLButtonElement).disabled&&!e.hidden)
   .sort((a,b)=>parseInt((b.textContent||'').trim())-parseInt((a.textContent||'').trim()))[0]);
 const requestedResolution=(quality.textContent||'').trim().match(/^\d{3,4}p/)![0];
 // Keep the stable execution token on the generation tile only. Flow rerenders
 // menu items while the menu opens, which can discard attributes added to its
 // React-owned 1080p item before the native click resolves it.
 if(nativeChoice){return {attempted:false,nativeChoiceReady:true,requestedResolution};}
 quality.click();
 return {attempted:true,requestedResolution};
}

/** Read the completed browser-local export in its owning Flow page. */
export async function readFlowExportVideoInPage(url:string){
 if(location.hostname!=='flow.google.com'||(!url.startsWith('blob:https://flow.google.com/')&&!url.startsWith('https://flow.google.com/')))throw Error('FLOW_EXPORT_INVALID_URL');
 const response=await fetch(url,{credentials:'include'});
 if(!response.ok)throw Error('FLOW_EXPORT_READ_FAILED: '+response.status);
 const blob=await response.blob();
 if(!blob.size||blob.size>50*1024*1024||!/^video\//.test(blob.type))throw Error('FLOW_EXPORT_INVALID_VIDEO');
 const bytes=new Uint8Array(await blob.arrayBuffer());let binary='';
 for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000));
 return {dataUrl:`data:${blob.type};base64,${btoa(binary)}`,bytes:blob.size,mimeType:blob.type};
}

/** Observe real Chrome download lifecycle. No result until nonempty file completes. */
export async function observeFlowExport(_tabId:number,title:string,activate:()=>Promise<unknown>,timeoutMs=300000){
 const prefix=title.normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu,'').toLowerCase().slice(0,20);
 if(prefix.length<5)throw Error('FLOW_EXPORT_TITLE_UNSAFE');
 let id:number|undefined;
 let resolveDone:(v:any)=>void, rejectDone:(e:Error)=>void;
 const done=new Promise<any>((resolve,reject)=>{resolveDone=resolve;rejectDone=reject;});
 const inspect=async()=>{if(id===undefined)return;try{const [item]=await chrome.downloads.search({id});if(item?.state==='interrupted')throw Error('FLOW_EXPORT_INTERRUPTED: '+item.error);if(item?.state==='complete'){if(!(item.bytesReceived>0))throw Error('FLOW_EXPORT_EMPTY');resolveDone({downloadId:id,filename:item.filename,bytes:item.bytesReceived,url:item.finalUrl||item.url});}}catch(e:any){rejectDone(e);}};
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
 try{const choice:any=await activate();const receipt=await done;return {...receipt,resolution:choice?.requestedResolution||'original'};}finally{clearTimeout(timer);clearInterval(poll);chrome.downloads.onCreated.removeListener(created);chrome.downloads.onChanged.removeListener(changed);}
}
