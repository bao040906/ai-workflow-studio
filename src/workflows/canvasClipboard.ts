import type {WorkflowDefinition} from './types';
export interface CanvasClipboard {kind:'ai-workflow-studio/nodes';version:1;nodes:WorkflowDefinition['nodes'];edges:WorkflowDefinition['edges'];}
export function copySelection(wf:WorkflowDefinition,ids:string[]):CanvasClipboard{
 const selected=new Set(ids);
 return JSON.parse(JSON.stringify({kind:'ai-workflow-studio/nodes',version:1,nodes:wf.nodes.filter(n=>selected.has(n.id)),edges:wf.edges.filter(e=>selected.has(e.source)&&selected.has(e.target))},(_key,value)=>typeof value==='function'?undefined:value));
}
export function pasteSelection(wf:WorkflowDefinition,fragment:CanvasClipboard,point:{x:number;y:number},token=crypto.randomUUID()):WorkflowDefinition{
 if(fragment.kind!=='ai-workflow-studio/nodes'||fragment.version!==1||!fragment.nodes.length)throw Error('Clipboard does not contain Canvas nodes');
 const mapping=new Map(fragment.nodes.map(n=>[n.id,n.id+'_'+token]));
 const slugs=new Map(fragment.nodes.filter(n=>n.data.slug).map(n=>[n.data.slug!,n.data.slug+'_'+token.replace(/-/g,'_')]));
 const rewrite=(value:any):any=>typeof value==='string'?value.replace(/@([a-zA-Z0-9_]+)/g,(match,slug)=>slugs.has(slug)?'@'+slugs.get(slug):match):Array.isArray(value)?value.map(rewrite):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,rewrite(v)])):value;
 const x=Math.min(...fragment.nodes.map(n=>n.position.x)),y=Math.min(...fragment.nodes.map(n=>n.position.y));
 const nodes=fragment.nodes.map(n=>({...structuredClone(n),id:mapping.get(n.id)!,selected:true,position:{x:point.x+n.position.x-x,y:point.y+n.position.y-y},data:{...structuredClone(n.data),slug:n.data.slug?slugs.get(n.data.slug):undefined,config:rewrite(n.data.config),status:'idle' as const,result:undefined,error:undefined,progress:undefined}}));
 return {...wf,nodes:[...wf.nodes.map(n=>({...n,selected:false})),...nodes],edges:[...wf.edges,...fragment.edges.map(e=>({...e,id:e.id+'_'+token,source:mapping.get(e.source)!,target:mapping.get(e.target)!}))]};
}
export function parseClipboard(text:string):CanvasClipboard{
 const value=JSON.parse(text);if(value?.kind!=='ai-workflow-studio/nodes'||value.version!==1||!Array.isArray(value.nodes)||!Array.isArray(value.edges))throw Error('Clipboard does not contain Canvas nodes');return value;
}
