import { exportFlowVideoInPage, observeFlowExport } from '../../providers/flow/exportVideo';
const choices=new Map<string,{tabId:number;projectUrl:string;title:string}>();
let exporting=false;
export async function listExistingVideos(){
 choices.clear();
 const tabs=await chrome.tabs.query({url:'https://flow.google.com/project/*'});
 if(tabs.length!==1||!tabs[0].id)throw Error('Mở đúng một tab project Flow để chọn video.');
 const tab=tabs[0];
 const results=await chrome.scripting.executeScript({target:{tabId:tab.id!},func:()=>Array.from(document.querySelectorAll<HTMLElement>('flow-grid-tile-container')).filter(tile=>tile.querySelector('flow-video-tile')&&!tile.querySelector('flow-pending-tile')).slice(0,50).map(tile=>{const token='snap_existing_'+crypto.randomUUID().replaceAll('-','');tile.setAttribute('data-aiws-export',token);return {token,title:tile.getAttribute('aria-label')||tile.querySelector('button[aria-label]')?.getAttribute('aria-label')||tile.textContent?.trim().slice(0,150)||'Video Flow'};})});
 const videos=results[0]?.result||[];
 for(const v of videos)choices.set(v.token,{tabId:tab.id!,projectUrl:tab.url!,title:v.title});
 return {videos};
}
export async function saveExistingVideo(payload:any,save:(action:string,payload:any)=>Promise<any>){
 if(exporting)throw Error('Đang tải một video. Kiểm tra Downloads trước khi thử lại.');
 const choice=choices.get(payload.token);if(!choice)throw Error('Đọc lại danh sách video trước khi tải.');
 exporting=true;
 let rename:any;
 try{
  const tab=await chrome.tabs.get(choice.tabId);if(tab.url!==choice.projectUrl)throw Error('FLOW_PROJECT_CHANGED');
  const directory=(await save('check-directory',{directory:payload.directory})).directory;
  const filename='file-agent_existing_'+crypto.randomUUID().replaceAll('-','')+'.mp4';
  const prefix=choice.title.normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu,'').toLowerCase().slice(0,20);
  if(prefix.length<5)throw Error('FLOW_EXPORT_TITLE_UNSAFE');
  const claimed=new Set<number>();
  rename=(item:chrome.downloads.DownloadItem,suggest:(options?:{filename?:string;conflictAction?:"uniquify"|"overwrite"|"prompt"})=>void)=>{
   const name=item.filename.split(/[\\/]/).pop()!.normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu,'').toLowerCase();
   if((item.url.startsWith('blob:https://flow.google.com/')||item.url.startsWith('https://flow.google.com/'))&&name.startsWith(prefix)&&claimed.size===0){claimed.add(item.id);suggest({filename:'AI-Workflow-Studio/'+filename,conflictAction:'uniquify'});}else suggest();
  };
  chrome.downloads.onDeterminingFilename.addListener(rename);
  // Observer matches the stable filename assigned by this isolated export only.
  const receipt=await observeFlowExport(choice.tabId,filename,async()=>{
   await chrome.scripting.executeScript({target:{tabId:choice.tabId},world:'MAIN',func:exportFlowVideoInPage,args:[payload.token,false,true]});
  },180000,'original');
  const result=await save('save-video',{directory,sourcePath:receipt.filename,filename});
  choices.delete(payload.token);
  return {finalPath:result.finalPath,bytes:receipt.bytes,resolution:'original'};
 }finally{if(rename)chrome.downloads.onDeterminingFilename.removeListener(rename);exporting=false;}
}