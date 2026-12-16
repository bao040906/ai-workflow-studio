import type {WorkflowDefinition, WorkflowNodeType} from './types';
export const CATALOG:Array<{type:WorkflowNodeType;label:string;description:string}>=[
{type:'reference_media',label:'Image/Video',description:'Upload or select reference media'},
{type:'text',label:'Prompt',description:'Text prompt and @slug composition'},
{type:'flow_generate',label:'Flow · Image/Video Generate',description:'Create images and videos with Google Flow'},
{type:'muse',label:'Muse - Image/Video Generate',description:'Create videos and images with Muse (Spark 1.3)'},
{type:'chatgpt',label:'GPT Image',description:'Requires configured API key'},
{type:'grok',label:'Grok · Images/Videos',description:'Provider capabilities depend on API configuration'},
{type:'gemini',label:'Gemini',description:'Requires configured API key'},
{type:'merge_videos',label:'Merge videos',description:'Join video1 and video2 in order'},
{type:'download',label:'Auto Download',description:'Download upstream media'},
{type:'text_extract',label:'Text Extract',description:'Marker, regex or JSON extraction'},
{type:'telegram',label:'Telegram',description:'Send text through your bot; live sending has side effects'},
{type:'note_group',label:'Note',description:'Canvas annotation'},
{type:'ai_agent',label:'AI Agent',description:'Prompt enhancement'},
{type:'wait',label:'Wait',description:'Delay between steps'},
{type:'transform',label:'Transform',description:'Resize, crop, rotate images'},
{type:'condition',label:'Condition',description:'True/false branches'},
{type:'merge_data',label:'Merge Data',description:'Collect connected values'},
{type:'output',label:'Output',description:'Inspect final result'}];
export function inputsFor(type:string):string[]{
 if(type==='text'||type==='note_group'||type==='reference_media')return [];
 if(type==='muse')return ['ref_media','prompt'];
 if(['flow_generate','chatgpt','grok','gemini'].includes(type))return type==='flow_generate'?['prompt','ref_media','first_frame','last_frame']:['prompt'];
 if(type==='merge_videos')return ['video1','video2'];
 if(type==='telegram')return ['text','image'];
 if(['text_extract','ai_agent'].includes(type))return ['text'];
 return ['input'];
}
export function duplicateNodes(wf:WorkflowDefinition,ids:string[],branch=false):WorkflowDefinition{
 const selected=new Set(ids);if(branch){let changed=true;while(changed){changed=false;for(const e of wf.edges)if(selected.has(e.source)&&!selected.has(e.target)){selected.add(e.target);changed=true;}}}
 const suffix='_copy_'+Date.now();const mapping=new Map([...selected].map(id=>[id,id+suffix]));
 const nodes=wf.nodes.filter(n=>selected.has(n.id)).map(n=>({...structuredClone(n),id:mapping.get(n.id)!,position:{x:n.position.x+70,y:n.position.y+80},data:{...structuredClone(n.data),label:n.data.label+' (copy)',slug:n.data.slug?n.data.slug+suffix:undefined,status:'idle' as const,result:undefined,error:undefined}}));
 return {...wf,nodes:[...wf.nodes,...nodes],edges:[...wf.edges,...wf.edges.filter(e=>selected.has(e.target)).map(e=>({...e,id:e.id+suffix,source:mapping.get(e.source)||e.source,target:mapping.get(e.target)!}))]};
}
export function layoutNodes(wf:WorkflowDefinition):WorkflowDefinition{
 const ranks=new Map<string,number>();const pending=new Set(wf.nodes.map(n=>n.id));
 while(pending.size){let changed=false;for(const id of pending){const parents=wf.edges.filter(e=>e.target===id).map(e=>e.source);if(parents.every(p=>ranks.has(p))){ranks.set(id,parents.length?1+Math.max(...parents.map(p=>ranks.get(p)!)):0);pending.delete(id);changed=true;}}if(!changed)throw Error('Cannot arrange a cyclic workflow');}
 const rows=new Map<number,number>();return {...wf,nodes:wf.nodes.map(n=>{const rank=ranks.get(n.id)!;const row=rows.get(rank)||0;rows.set(rank,row+1);return {...n,position:{x:rank*420,y:row*400}};})};
}
export function validateWorkflow(value:any):asserts value is WorkflowDefinition{
 if(!value||!Array.isArray(value.nodes)||!Array.isArray(value.edges))throw Error('Invalid workflow JSON');
 const ids=new Set<string>();for(const [index,n] of value.nodes.entries()){
  const label=typeof n?.id==='string'&&n.id.trim()?`node "${n.id}"`:`node at index ${index}`;
  if(!n||typeof n!=='object')throw Error(`Invalid Canvas ${label}: expected an object`);
  if(typeof n.id!=='string'||!n.id.trim())throw Error(`Invalid Canvas ${label}: missing node id`);
  if(ids.has(n.id))throw Error(`Invalid Canvas ${label}: duplicate node id`);
  const type=n.data?.type;
  if(!CATALOG.some(c=>c.type===type))throw Error(`Invalid Canvas ${label}: unsupported node type "${String(type??'')||'(missing)'}"`);
  const x=n.position?.x,y=n.position?.y;
  if(!Number.isFinite(x)||!Number.isFinite(y))throw Error(`Invalid Canvas ${label}: position must contain finite x and y (x=${String(x)}, y=${String(y)})`);
  ids.add(n.id);
 }
 for(const [index,e] of value.edges.entries()){
  if(!e||!ids.has(e.source)||!ids.has(e.target))throw Error(`Invalid Canvas connection at index ${index}: references a missing node`);
 }
}
