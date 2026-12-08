import React, {useEffect,useState} from 'react';
import {Handle,Position,NodeResizer} from '@xyflow/react';
import {inputsFor} from '../canvasModel';
import {FlowAdapter} from '../../providers/flowAdapter';
import {isFlowAsbUrl} from '../../providers/flow/mediaTransport';
export function CanvasNode({id,data,selected}:any){
 const d=data;const cfg=d.config||{};const media=['flow_generate','muse','reference_media','chatgpt','grok','gemini'].includes(d.type);
 const result=typeof d.result==='string'?d.result:d.result?.outputUrl||d.result?.url;
 const url=result||cfg.mediaUrl;const text=d.type==='text'?cfg.text:cfg.text||cfg.prompt;
 const needsFlowRead=d.type==='flow_generate'&&typeof url==='string'&&isFlowAsbUrl(url);
 const [flowPreview,setFlowPreview]=useState<{source:string;url?:string;error?:string}|null>(null);
 useEffect(()=>{
  if(!needsFlowRead){setFlowPreview(null);return;}
  let active=true;
  new FlowAdapter().getImageDataUrl(url).then(dataUrl=>{
   if(active)setFlowPreview({source:url,url:dataUrl});
  }).catch((error:any)=>{
   if(active)setFlowPreview({source:url,error:error?.message||'Cannot load Flow image'});
  });
  return()=>{active=false;};
 },[needsFlowRead,url]);
 const previewUrl=needsFlowRead?(flowPreview?.source===url?flowPreview.url:undefined):url;
 const previewError=needsFlowRead&&flowPreview?.source===url?flowPreview.error:undefined;
 const portIcon=(p:string)=>p==='prompt'||p==='text'?'T':p.includes('video')?'🎥':'🖼';
 const outIcon=d.type==='text'?'T':cfg.mediaType==='Video'?'🎥':'🖼';
 return <div className={'studio-node '+(selected?'is-selected ':'')+(d.enabled===false?'is-disabled ':'')+(d.type==='note_group'?'note-node':'')}>
 {d.type==='note_group'&&<NodeResizer minWidth={250} minHeight={150} isVisible={selected}/>}
 <header><span>{media?'◇':d.type==='text'?'T':'▤'} {d.label}</span><button title="Node menu" onClick={()=>d.onAction?.('menu',id)}>···</button></header>
 {inputsFor(d.type).map((p,i,arr)=><Handle key={p} type="target" position={Position.Left} id={p} title={p} style={{top:45+i*(180/Math.max(arr.length,1)),width:20,height:20,display:'flex',alignItems:'center',justifyContent:'center',fontSize:10,color:'#fff',background:p==='prompt'||p==='text'?'#7c6fa8':p.includes('frame')?'#3d9e95':'#525b76'}}><span style={{pointerEvents:'none',lineHeight:1}}>{portIcon(p)}</span></Handle>)}
 {media?<div className="media-preview" onDoubleClick={()=>d.onAction?.('settings',id)}>{previewUrl?(/\.(mp4|webm)(\?|$)|^data:video/.test(previewUrl)?<video src={previewUrl} controls className="nodrag"/>:<img src={previewUrl} alt="Node media"/>):<span title={previewError}>{previewError?'Không tải được ảnh Flow':needsFlowRead?'Đang lấy ảnh Flow…':cfg.mediaType==='Video'?'▻':'▧'}</span>}</div>:<div className="text-preview" onDoubleClick={()=>d.onAction?.('settings',id)}>{text||'Double-click to configure'}</div>}
 <footer><span>{d.type==='flow_generate'?'✦ Google Flow':d.type==='muse'?'✦ Muse Spark 1.3':d.slug?'@'+d.slug:d.type}</span><span>{d.status||'idle'}</span><button title="Settings" onClick={()=>d.onAction?.('settings',id)}>⚙</button></footer>
 {d.error&&<div className="node-error">{d.error}</div>}
 <Handle type="source" position={Position.Right} id="output" title="output" style={{top:55,width:20,height:20,display:'flex',alignItems:'center',justifyContent:'center',fontSize:10,color:'#fff',background:d.type==='text'?'#7c6fa8':'#525b76'}}><span style={{pointerEvents:'none',lineHeight:1}}>{outIcon}</span></Handle>
 {d.type==='condition'&&['true','false'].map((p,i)=><Handle key={p} type="source" position={Position.Right} id={p} title={p} style={{top:100+i*40}}/>)}
 </div>;
}
