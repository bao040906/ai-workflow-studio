import React,{useEffect,useState} from 'react';
import {db} from '../../storage/db';

type UpdateState={protocol:number;configured:boolean;extensionDirectory:string;installedVersion?:string;runningBridgeVersion:string;latest?:{version:string;commit:string;notes:string};available?:boolean};
const messages:Record<string,string>={
 UPDATE_EXTENSION_DIRECTORY_REQUIRED:'Chọn đúng thư mục extension đã nạp trong chrome://extensions.',
 UPDATE_WRONG_EXTENSION_DIRECTORY:'Thư mục này không phải bản AI Workflow Studio đã giải nén.',
 UPDATE_ALREADY_CURRENT:'Đã cài phiên bản mới nhất.',UPDATE_CHANNEL_NOT_PUBLISHED:'Kênh Git chưa có bản phát hành.',
 UPDATE_BUSY:'Đang tải hoặc cài bản cập nhật. Hãy chờ hoàn tất.',UPDATE_AGENTS_BUSY:'Agent đang chạy. Hoàn tất hoặc dừng Agent trước khi cập nhật.',
 UPDATE_HASH_MISMATCH:'File tải về chưa khớp bản phát hành; chưa áp dụng thay đổi.',UPDATE_CHANNEL_CHANGED_CHECK_AGAIN:'Có bản phát hành mới trong lúc thao tác. Bấm kiểm tra lại.',
 UPDATE_MANIFEST_OR_PERMISSIONS_CHANGED:'Bản này thay đổi quyền extension. Cần cập nhật thủ công để xem lại quyền.',
 UPDATE_RECOVERY_REQUIRED:'Lần cập nhật trước bị gián đoạn. Giữ nguyên thư mục sao lưu và kiểm tra bridge trước khi thử lại.',
};
async function assertIdle(){
 const batch=(await chrome.storage.local.get('aiws_file_agent_batch')).aiws_file_agent_batch;
 if(batch&&['running','paused'].includes(batch.status))throw Error('UPDATE_AGENTS_BUSY');
 const jobs=await db.jobs.toArray();if(jobs.some(j=>['running','preparing','submitting','processing','downloading','queued'].includes(j.state.toLowerCase())))throw Error('UPDATE_AGENTS_BUSY');
 const tabs=await chrome.tabs.query({url:'https://ai-workflow-studio-canvas.ngocjbaor-1619.chatgpt.site/canvas*'});
 for(const tab of tabs.filter(t=>t.id)){const result=await chrome.scripting.executeScript({target:{tabId:tab.id!},func:()=>{const button=document.querySelector('button[title="Run (Ctrl+Enter)"]') as HTMLButtonElement|null;return !!button?.disabled;}});if(result.some(r=>r.result===true))throw Error('UPDATE_AGENTS_BUSY');}
}
export function VersionSettings({token}:{token:string}){
 const [state,setState]=useState<UpdateState>(),[directory,setDirectory]=useState(''),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[reload,setReload]=useState(false);
 const current=chrome.runtime.getManifest().version;
 const api=async(action:string,payload:Record<string,unknown>={})=>{
  if(!token.trim())throw Error('Nhập và lưu khóa bridge ở trên trước.');
  const response=await fetch('http://127.0.0.1:8765/updates/'+action,{method:'POST',credentials:'omit',headers:{Authorization:'Bearer '+token.trim(),'Content-Type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(action==='install'?180000:60000),targetAddressSpace:'loopback'} as RequestInit);
  const body=await response.json();if(!response.ok||!body.success)throw Error(body.errorCode||'Bridge cần được cài bộ cập nhật lần đầu.');return body.result;
 };
 const act=async(fn:()=>Promise<void>)=>{setBusy(true);setMessage('');try{await fn();}catch(e:any){setMessage(messages[e.message]||e.message);}finally{setBusy(false);}};
 useEffect(()=>{let live=true;if(token.trim())void api('status').then(r=>{if(live){setState(r);setDirectory(r.extensionDirectory);if(r.installedVersion&&r.installedVersion!==current)setReload(true);}}).catch(()=>{});return()=>{live=false;};},[token]);
 return <section aria-label="Cập nhật phiên bản" style={{background:'#172337',border:'1px solid #445c80',borderRadius:12,padding:14,display:'grid',gap:10}}>
  <h3 style={{margin:0,fontSize:16}}>Cập nhật phiên bản</h3>
  <div style={{display:'flex',gap:12,flexWrap:'wrap'}}><strong>Extension {current}</strong>{state&&<span>Bridge {state.runningBridgeVersion}</span>}</div>
  <a href="https://github.com/bao040906/ai-workflow-studio" target="_blank" rel="noreferrer">Mã nguồn & bản phát hành trên GitHub</a>
  <p style={{margin:0,fontSize:13,lineHeight:1.6}}>Bridge tải bản mới vào đúng thư mục đang cài và sao lưu trước khi thay đổi. Workflow, khóa và batch được giữ nguyên. Canvas Web nhận bản mới khi tải lại trang.</p>
  <label style={{fontSize:14}}>Thư mục extension đã cài<input value={directory} disabled={busy||reload} onChange={e=>setDirectory(e.target.value)} placeholder="Xem đường dẫn trong chrome://extensions → Chi tiết"/></label>
  <div style={{display:'flex',gap:8,flexWrap:'wrap'}}><button className="btn btn-secondary" disabled={busy||reload||!directory.trim()} onClick={()=>void act(async()=>{const r=await api('configure',{extensionDirectory:directory.trim()});setState(r);setMessage('Đã lưu thư mục nhận bản cập nhật.');})}>Lưu thư mục cập nhật</button>
  <button className="btn btn-primary" disabled={busy||reload} onClick={()=>void act(async()=>{const r=await api('check');setState(r);setDirectory(r.extensionDirectory);setMessage(r.available?'Có bản '+r.latest.version+'. Sẵn sàng cập nhật.':r.configured?'Bạn đang dùng bản mới nhất.':'Đã đọc phiên bản mới. Nhập thư mục extension để cập nhật.');})}>{busy?'Đang kiểm tra / cập nhật…':'Kiểm tra phiên bản mới'}</button></div>
  {state?.latest&&<div><strong>Phiên bản trên Git: {state.latest.version}</strong><p style={{whiteSpace:'pre-line',margin:'6px 0',fontSize:13}}>{state.latest.notes}</p></div>}
  {state?.available&&!reload&&<button className="btn btn-primary" disabled={busy||!state.configured} onClick={()=>void act(async()=>{await assertIdle();await chrome.storage.local.set({aiws_update_in_progress:Date.now()});try{await api('install',{version:state.latest!.version,commit:state.latest!.commit,confirmIdle:true});setReload(true);setMessage('Đã cài bản mới và yêu cầu khởi động lại bridge. Bấm nạp lại extension để dùng.');}finally{await chrome.storage.local.remove('aiws_update_in_progress');}})}>Cập nhật lên {state.latest!.version}</button>}
  {reload&&<button className="btn btn-primary" disabled={busy} onClick={()=>void act(async()=>{await assertIdle();chrome.runtime.reload();})}>Nạp lại extension để dùng bản mới</button>}
  <p role="status" style={{margin:0,lineHeight:1.5,fontSize:13}}>{message}</p>
 </section>;
}
