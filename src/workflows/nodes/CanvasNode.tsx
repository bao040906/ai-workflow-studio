import {mediaPreviewInfo,readFlowPreview} from '../flowPreview';
import React,{useEffect,useState} from 'react';
import {Handle,Position,NodeResizer} from '@xyflow/react';
import {inputsFor} from '../canvasModel';
import {db} from '../../storage/db';
export function CanvasNode({id,data,selected}:any){
 const d=data;const cfg=d.config||{};const media=['flow_generate','muse','reference_media','chatgpt','grok','gemini'].includes(d.type);
 const [storedUrl,setStoredUrl]=useState('');
 useEffect(()=>{let active=true;let objectUrl='';if(!cfg.mediaId){setStoredUrl('');return()=>{active=false;};}void db.media.get(String(cfg.mediaId)).then(item=>{if(!active||!item?.data)return;objectUrl=URL.createObjectURL(item.data);setStoredUrl(objectUrl);}).catch(()=>{});return()=>{active=false;if(objectUrl)URL.revokeObjectURL(objectUrl);};},[cfg.mediaId]);
 const preview=mediaPreviewInfo(d.result,cfg);
 const [flowUrl,setFlowUrl]=useState('');
 const [previewError,setPreviewError]=useState('');
 useEffect(()=>{let active=true;let objectUrl='';setFlowUrl('');setPreviewError('');
 if(preview.url?.startsWith('https://flow.google.com/asb/')&&preview.handle){
  void readFlowPreview(preview.url,preview.handle).then(async data=>{const blob=await(await fetch(data)).blob();if(!active)return;objectUrl=URL.createObjectURL(blob);setFlowUrl(objectUrl);}).catch(()=>{if(active)setPreviewError('Không tải được bản xem trước. Mở kết quả trong Flow.');});
 }
 return()=>{active=false;if(objectUrl)URL.revokeObjectURL(objectUrl);};},[preview.url,preview.handle?.tabId,preview.handle?.projectId]);
 const url=flowUrl||preview.url||cfg.mediaUrl||storedUrl;const text=d.type==='text'?cfg.text:cfg.text||cfg.prompt;
 const portIcon=(p:string)=>p==='prompt'||p==='text'?'T':p.includes('video')?'🎥':'🖼';
 const outIcon=d.type==='text'?'T':cfg.mediaType==='Video'?'🎥':'🖼';
 return <div className={'studio-node '+(selected?'is-selected ':'')+(d.enabled===false?'is-disabled ':'')+(d.type==='note_group'?'note-node':'')}>
 {d.type==='note_group'&&<NodeResizer minWidth={250} minHeight={150} isVisible={selected}/>}
 <header><span>{media?'◇':d.type==='text'?'T':'▤'} {d.label}</span><button title="Node menu" onClick={()=>d.onAction?.('menu',id)}>···</button></header>
 {inputsFor(d.type).map((p,i,arr)=><Handle key={p} type="target" position={Position.Left} id={p} title={p} style={{top:45+i*(180/Math.max(arr.length,1)),width:20,height:20,display:'flex',alignItems:'center',justifyContent:'center',fontSize:10,color:'#fff',background:p==='prompt'||p==='text'?'#7c6fa8':p.includes('frame')?'#3d9e95':'#525b76'}}><span style={{pointerEvents:'none',lineHeight:1}}>{portIcon(p)}</span></Handle>)}
 {media?<div className="media-preview" onDoubleClick={()=>d.onAction?.('settings',id)}>{url?(preview.isVideo?<video src={url} controls className="nodrag"/>:<img src={url} alt="Node media" referrerPolicy="no-referrer"/>):<span>{cfg.mediaType==='Video'?'▻':'▧'}</span>}</div>:<div className="text-preview" onDoubleClick={()=>d.onAction?.('settings',id)}>{text||'Double-click to configure'}</div>}
 <footer><span>{d.type==='flow_generate'?'✦ Google Flow':d.type==='muse'?'✦ Muse Spark 1.3':d.slug?'@'+d.slug:d.type}</span><span>{d.status||'idle'}</span><button title="Settings" onClick={()=>d.onAction?.('settings',id)}>⚙</button></footer>
 {previewError&&<a href={preview.handle?'https://flow.google.com/project/'+preview.handle.projectId:url} target="_blank" rel="noreferrer">{previewError}</a>}
 {d.error&&<div className="node-error">{d.error}</div>}
 <Handle type="source" position={Position.Right} id="output" title="output" style={{top:55,width:20,height:20,display:'flex',alignItems:'center',justifyContent:'center',fontSize:10,color:'#fff',background:d.type==='text'?'#7c6fa8':'#525b76'}}><span style={{pointerEvents:'none',lineHeight:1}}>{outIcon}</span></Handle>
 {d.type==='condition'&&['true','false'].map((p,i)=><Handle key={p} type="source" position={Position.Right} id={p} title={p} style={{top:100+i*40}}/>)}
 </div>;
}
