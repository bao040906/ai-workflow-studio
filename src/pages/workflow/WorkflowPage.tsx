import {AgentPanel} from '../../integrations/fileAgent/AgentPanel';
import React,{useState,useEffect,useRef} from 'react';
import {ReactFlow,Background,MiniMap,Controls,useReactFlow,applyNodeChanges,applyEdgeChanges,addEdge} from '@xyflow/react';
import {removeCanvasElements} from '../../workflows/canvasDeletion';
import {DeletableEdge} from '../../workflows/DeletableEdge';
import {CanvasNode} from '../../workflows/nodes/CanvasNode';
import {NodeInspector} from '../../workflows/NodeInspector';
import {CATALOG,duplicateNodes,layoutNodes,validateWorkflow} from '../../workflows/canvasModel';
import {WorkflowEngine} from '../../workflows/engine';
import {providerRegistry} from '../../providers/registry';
import {localCanvasExample} from '../../workflows/localCanvasExample';
import {manicureBranch} from '../../workflows/manicureBranch';
import type {WorkflowDefinition,WorkflowNodeType} from '../../workflows/types';
import {db} from '../../storage/db';
import {copySelection,pasteSelection,parseClipboard,type CanvasClipboard} from '../../workflows/canvasClipboard';
import {newCanvasProject,saveCanvasProject,listCanvasProjects,cloneCanvasProject,DEFAULT_EXECUTION} from '../../workflows/canvasProjects';
import {getStartImageNodes,replaceStartNodeImages,storeA1ImageDataUrl} from '../../workflows/bulkInputImages';
import {addA1ProductWorkflow,listA1CanvasProductBranches,validateA1ProductTemplate,type A1CanvasProduct,type A1VideoProvider} from '../../workflows/a1ProductWorkflow';
import {prepareA1Batch} from '../../workflows/a1Batch';
import type {CanvasAutomationApi} from '../../workflows/canvasAutomationApi';
import './canvas.css';
const nodeTypes={universal:CanvasNode};
const edgeTypes={deletable:DeletableEdge};
const clean=(wf:any)=>JSON.parse(JSON.stringify(wf,(_k,v)=>typeof v==='function'?undefined:v));
const blank:WorkflowDefinition={id:'canvas-draft',name:'New AI Workflow',description:'',version:1,nodes:[],edges:[]};
export default function WorkflowPage(){
 const [agentsOpen,setAgentsOpen]=useState(false);
 const [wf,setWf]=useState<WorkflowDefinition>(blank),[selected,setSelected]=useState<string|null>(null),[catalog,setCatalog]=useState(false),[search,setSearch]=useState(''),[pan,setPan]=useState(false),[light,setLight]=useState(false),[settings,setSettings]=useState(false),[running,setRunning]=useState(false),[menu,setMenu]=useState<string|null>(null),[notice,setNotice]=useState(''),[library,setLibrary]=useState<any[]|null>(null),[ready,setReady]=useState(false),[saved,setSaved]=useState(false);
 const [projects,setProjects]=useState<any[]>([]),[projectsOpen,setProjectsOpen]=useState(false),[selection,setSelection]=useState<string[]>([]),[edgeSelection,setEdgeSelection]=useState<string[]>([]);
 const [connOpen,setConnOpen]=useState(false),[connChecking,setConnChecking]=useState(false),[connStatus,setConnStatus]=useState<{flow?:any;muse?:any;checkedAt?:string}>({});
 const checkConnections=async()=>{setConnOpen(true);setConnChecking(true);try{const [flow,muse]=await Promise.all([providerRegistry.get('flow').getStatus(),providerRegistry.get('muse').getStatus()]);setConnStatus({flow,muse,checkedAt:new Date().toLocaleTimeString()});}finally{setConnChecking(false);}};
 const [execution,setExecution]=useState({delaySeconds:0,stopOnError:false,parallel:false,retryCount:0,timeoutSeconds:600});
 const undoStack=useRef<WorkflowDefinition[]>([]),redoStack=useRef<WorkflowDefinition[]>([]),wfRef=useRef(wf),runRef=useRef(false),cancelRef=useRef(false);const copiedNode=useRef<CanvasClipboard|null>(null);const file=useRef<HTMLInputElement>(null),bulkFiles=useRef<HTMLInputElement>(null);const flow=useReactFlow();wfRef.current=wf;
 const setGraph=(next:WorkflowDefinition)=>{wfRef.current=next;setWf(next);};
 const commit=(next:WorkflowDefinition)=>{undoStack.current.push(clean(wfRef.current));if(undoStack.current.length>60)undoStack.current.shift();redoStack.current=[];setGraph(clean(next));setSaved(false);};
 const undo=()=>{const prev=undoStack.current.pop();if(prev){redoStack.current.push(clean(wfRef.current));setGraph(prev);setSaved(false);}};
 const redo=()=>{const next=redoStack.current.pop();if(next){undoStack.current.push(clean(wfRef.current));setGraph(next);setSaved(false);}};
 const refreshProjects=async()=>setProjects(await listCanvasProjects());
 const remember=(id:string)=>{try{localStorage.setItem('aiws.activeCanvas',id);}catch{}};
 useEffect(()=>{(async()=>{try{const rows=await listCanvasProjects();let id='';try{id=localStorage.getItem('aiws.activeCanvas')||'';}catch{}const row=rows.find(r=>r.id===id)||rows.find(r=>r.id==='canvas-draft')||rows[0];const value=row||newCanvasProject('Project 1');if(!row)await saveCanvasProject(value);setWf(value);setExecution({...DEFAULT_EXECUTION,...value.execution});remember(value.id);await refreshProjects();setReady(true);}catch(e:any){setNotice('Could not load projects: '+e.message);}})();},[]);
 const persistCurrent=async()=>{const value={...clean(wfRef.current),execution};await saveCanvasProject(value);if(wfRef.current.id===value.id)setSaved(true);await refreshProjects();};
 const replaceStartImages=async(files:File[]|FileList)=>{if(runRef.current)throw Error('Stop the workflow before replacing start images.');const before=clean(wfRef.current);const replacement=await replaceStartNodeImages(before,files);await saveCanvasProject({...replacement.workflow,execution});undoStack.current.push(before);if(undoStack.current.length>60)undoStack.current.shift();redoStack.current=[];wfRef.current=replacement.workflow;setWf(replacement.workflow);setSaved(true);await refreshProjects();setNotice('Updated '+replacement.startNodeIds.length+' start image node(s). Prompts and connections were preserved. Click Run to start the workflow.');return{replacedNodes:replacement.startNodeIds.length,storedImages:replacement.storedMediaIds.length,nodeIds:replacement.startNodeIds};};
 const addProductWorkflow=async(product:A1CanvasProduct)=>{if(!ready)throw Error('A1_CANVAS_NOT_READY');if(runRef.current)throw Error('A1_CANVAS_BUSY');const media=await storeA1ImageDataUrl(product.imageDataUrl,product.imageName,product.jobId);const before=clean(wfRef.current);const result=addA1ProductWorkflow(before,product,media);if(result.workflow!==before){
  // Persist/validate first. Previously React state was switched to the clone
  // before validation completed, so one malformed node left the live editor in
  // a broken state and its autosave kept repeating the same failure.
  await saveCanvasProject({...result.workflow,execution});
  undoStack.current.push(before);if(undoStack.current.length>60)undoStack.current.shift();redoStack.current=[];wfRef.current=result.workflow;setWf(result.workflow);setSaved(true);await refreshProjects();
 }return{branch:result.branch,reused:result.reused,workflowId:result.workflow.id};};
 useEffect(()=>{if(!ready)return;const value={...clean(wf),execution};const timer=setTimeout(()=>{saveCanvasProject(value).then(()=>{if(wfRef.current.id===value.id)setSaved(true);return refreshProjects();}).catch(e=>setNotice('Save failed: '+e.message));},800);return()=>clearTimeout(timer);},[wf,ready,execution]);
 const save=async()=>{try{await persistCurrent();setNotice('Project saved locally');}catch(e:any){setNotice(e.message);}};
 const activate=(value:WorkflowDefinition)=>{setWf(value);setExecution({...DEFAULT_EXECUTION,...value.execution});remember(value.id);setSelected(null);setSelection([]);setMenu(null);setCatalog(false);setSettings(false);undoStack.current=[];redoStack.current=[];setSaved(true);setProjectsOpen(false);requestAnimationFrame(()=>flow.fitView({padding:.2,maxZoom:1}));};
 const switchProject=async(id:string)=>{if(runRef.current)return;try{await persistCurrent();const row=await db.workflows.get(id);if(!row)throw Error('Project not found');validateWorkflow(row);activate(row);}catch(e:any){setNotice(e.message);}};
 const createProject=async()=>{if(runRef.current)return;try{await persistCurrent();const next=newCanvasProject('Project '+(projects.length+1));await saveCanvasProject(next);await refreshProjects();activate(next);}catch(e:any){setNotice(e.message);}};
 const cloneProject=async()=>{if(runRef.current)return;try{await persistCurrent();const next=await cloneCanvasProject({...clean(wfRef.current),execution});await refreshProjects();activate(next);}catch(e:any){setNotice(e.message);}};
 const selectedIds=()=>selection.length?selection:selected?[selected]:[];
 const copyNodes=async()=>{const ids=selectedIds();if(!ids.length){setNotice('Select one or more nodes first');return;}const fragment=copySelection(wfRef.current,ids);copiedNode.current=fragment;try{void navigator.clipboard.writeText(JSON.stringify(fragment)).catch(()=>{});}catch{}setNotice(fragment.nodes.length+' node(s) copied with internal connections');};
 const pasteNodes=async()=>{if(runRef.current)return;try{let fragment=copiedNode.current;if(!fragment){try{const text=await Promise.race([navigator.clipboard.readText(),new Promise<string>((_,reject)=>setTimeout(()=>reject(Error('Clipboard read timed out')),1500))]);if(text.includes('ai-workflow-studio/nodes'))fragment=parseClipboard(text);}catch{}}if(!fragment)throw Error('Copy Canvas nodes first');const count=wfRef.current.nodes.length;const next=pasteSelection(clean(wfRef.current),fragment,flow.screenToFlowPosition({x:window.innerWidth*.4,y:window.innerHeight*.35}));validateWorkflow(next);commit(next);setSelected(null);setSelection(next.nodes.slice(count).map(n=>n.id));setNotice(fragment.nodes.length+' node(s) pasted');}catch(e:any){setNotice(e.message);}};
 const update=(patch:any)=>{if(!selected)return;commit({...wfRef.current,nodes:wfRef.current.nodes.map(n=>n.id===selected?{...n,data:{...n.data,...patch}}:n)});};
 const add=(type:WorkflowNodeType,label?:string,config:any={})=>{const id='node_'+Date.now()+'_'+Math.random().toString(36).slice(2,7);const pos=flow.screenToFlowPosition({x:window.innerWidth*.42,y:window.innerHeight*.4});const cfg=type==='flow_generate'?{mediaType:'Image',model:'nano-banana-2.1',thinkingLevel:'current',ratio:'9:16',duration:'default',...config}:type==='muse'?{mediaType:'Video',model:'spark-1.3',ratio:'9:16',duration:'10s',...config}:config;commit({...wfRef.current,nodes:[...wfRef.current.nodes,{id,type:'universal',position:pos,data:{type,label:label||CATALOG.find(c=>c.type===type)?.label||type,slug:type+'_'+wfRef.current.nodes.length,enabled:true,config:cfg}}]});setSelected(id);setCatalog(false);};
 const removeElements=(nodeIds:string[]=[],edgeIds:string[]=[])=>{
  if(runRef.current)return;
  const next=removeCanvasElements(wfRef.current,nodeIds,edgeIds);if(next===wfRef.current)return;
  commit(next);setSelection(ids=>ids.filter(id=>next.nodes.some(n=>n.id===id)));setEdgeSelection(ids=>ids.filter(id=>next.edges.some(e=>e.id===id)));
  if(nodeIds.includes(selected||''))setSelected(null);setMenu(null);
 };
 const remove=(id:string)=>removeElements([id]);
 const removeSelection=()=>removeElements(selectedIds(),edgeSelection);
 const run=async(only?:string,includeUpstream=true,includeDownstream=false,selectedNodeIds?:string[])=>{if(runRef.current)return;runRef.current=true;cancelRef.current=false;setRunning(true);setNotice('Running…');try{const def=clean(wfRef.current);if(selectedNodeIds?.length){const ids=new Set(selectedNodeIds);// Include independent prompt/media inputs of every downstream node too.
let inputsAdded=true;while(inputsAdded){inputsAdded=false;for(const edge of def.edges)if(ids.has(edge.target)&&!ids.has(edge.source)){ids.add(edge.source);inputsAdded=true;}}
def.nodes=def.nodes.filter((n:any)=>ids.has(n.id));def.edges=def.edges.filter((e:any)=>ids.has(e.source)&&ids.has(e.target));}else if(only){const ids=new Set([only]);let more=true;while(more){more=false;for(const e of def.edges)if(ids.has(e.target)&&!ids.has(e.source)){ids.add(e.source);more=true;}}if(includeDownstream){const downstream=new Set([only]);let changed=true;while(changed){changed=false;for(const e of def.edges)if(downstream.has(e.source)&&!downstream.has(e.target)){downstream.add(e.target);ids.add(e.target);changed=true;}}for(const n of def.nodes)if(downstream.has(n.id)&&n.id!==only){n.data={...n.data,status:'idle',result:undefined,error:undefined,progress:undefined};}}let extra=true;while(extra){extra=false;for(const edge of def.edges)if(ids.has(edge.target)&&!ids.has(edge.source)){ids.add(edge.source);extra=true;}}def.nodes=def.nodes.filter((n:any)=>ids.has(n.id));def.edges=def.edges.filter((e:any)=>ids.has(e.source)&&ids.has(e.target));}
 let failures=0;await WorkflowEngine.execute(def,(id,status,progress,result,error)=>{if(status==='failed')failures++;setWf(prev=>({...prev,nodes:prev.nodes.map(n=>n.id===id?{...n,data:{...n.data,status:status as any,progress,...(result!==undefined?{result}:status==='completed'?{result:undefined}:{}),...(['running','completed','skipped'].includes(status)?{error:undefined}:error===undefined?{}:{error})}}:n)}));},{...execution,onlyNodeId:only,reuseCompletedUpstream:Boolean(only&&!includeUpstream),shouldStop:()=>cancelRef.current});setNotice(cancelRef.current?'Stopped between nodes':failures?'Finished with '+failures+' failed node(s)':'Workflow finished');}catch(e:any){setNotice(e.message);}finally{runRef.current=false;setRunning(false);}};
 const startProductBatch=async(nodeIds:string[])=>{
  if(runRef.current)throw Error('A1_CANVAS_BUSY');
  let prepared;
  try{prepared=prepareA1Batch(wfRef.current,nodeIds);}catch(error:any){const details=String(error?.message||error);setNotice('A1-04 chưa chạy: '+details);throw error;}
  if(!prepared.nodeIds.length)return{started:false,nodeCount:0};
  await persistCurrent();
  if(runRef.current)throw Error('A1_CANVAS_BUSY');
  // Validate again after the asynchronous save in case the Canvas changed meanwhile.
  try{prepared=prepareA1Batch(wfRef.current,prepared.nodeIds);}catch(error:any){const details=String(error?.message||error);setNotice('A1-04 chưa chạy: '+details);throw error;}
  // run() claims runRef synchronously. A microtask wait here can mistake a quick
  // validation failure for a failed start and hide the Canvas error from A1-04.
  const task=run(undefined,true,false,prepared.nodeIds);
  if(!runRef.current)throw Error('A1_CANVAS_RUN_NOT_STARTED');
  void task;
  requestAnimationFrame(()=>flow.fitView({padding:.12,maxZoom:.45}));
  return{started:true,nodeCount:prepared.nodeIds.length};
 };
 useEffect(()=>{if(!ready)return;const api:CanvasAutomationApi={getStartImageNodes:()=>getStartImageNodes(wfRef.current),getA1ProductBranches:()=>listA1CanvasProductBranches(wfRef.current),validateProductTemplate:(provider:A1VideoProvider)=>validateA1ProductTemplate(wfRef.current,provider),replaceStartImages,addProductWorkflow, startProductBatch,run:async()=>{await persistCurrent();await run();}};window.aiwsCanvas=api;return()=>{if(window.aiwsCanvas===api)delete window.aiwsCanvas;};});
 const scanFlow=async(scanMore=false)=>{try{if(typeof chrome==='undefined'||!chrome.tabs)throw Error('Flow scan requires the installed extension');const tabs=await chrome.tabs.query({url:'https://flow.google.com/*'});if(!tabs[0]?.id)throw Error('Open your Google Flow project');const res=await chrome.tabs.sendMessage(tabs[0].id,{action:'SCAN_FLOW_MEDIA',payload:{scanMore}});if(!res?.success)throw Error(res?.error||'Reload extension and Flow tab');setLibrary(res.media.map((m:any,i:number)=>({...m,id:'flow-scan-'+i,flowUrl:m.url})));setNotice(res.media.length+' accessible Flow media items (video thumbnails excluded)');}catch(e:any){setNotice(e.message);}};
 const exportJson=()=>{const url=URL.createObjectURL(new Blob([JSON.stringify(clean(wfRef.current),null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download=(wfRef.current.name||'workflow')+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
 useEffect(()=>{const key=(e:KeyboardEvent)=>{if((e.target as HTMLElement)?.closest('input,textarea,select,[contenteditable=true]'))return;if(e.key==='Escape'){setCatalog(false);setSelected(null);setMenu(null);setSettings(false);}if(running)return;if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();removeSelection();return;}if(e.key.toLowerCase()==='n'&&!e.ctrlKey){e.preventDefault();setCatalog(true);}if(e.ctrlKey||e.metaKey){if(e.key==='s'){e.preventDefault();void save();}if(e.key==='Enter'){e.preventDefault();void run();}if(e.key==='z'){e.preventDefault();e.shiftKey?redo():undo();}if(e.key==='c'){e.preventDefault();void copyNodes();}if(e.key==='v'){e.preventDefault();void pasteNodes();}if(e.key==='a'){e.preventDefault();setSelection(wfRef.current.nodes.map(n=>n.id));setWf(prev=>({...prev,nodes:prev.nodes.map(n=>({...n,selected:true}))}));}if(e.key==='d'&&selected){e.preventDefault();commit(duplicateNodes(wfRef.current,[selected]));}}};window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[selected,selection,edgeSelection,running,execution]);
 const current=wf.nodes.find(n=>n.id===selected);
 const act=(action:string,id:string)=>{setSelected(id);if(action==='menu')setMenu(id);};
 return <div className={'canvas-studio '+(light?'light':'')}>
 <header className="canvas-brand floating"><button title="Toggle theme" onClick={()=>setLight(!light)}>☼</button><strong>✦ AI Workflow Studio</strong>{location.protocol!=='chrome-extension:'&&<span title="Projects are stored in this browser for this web address. Flow automation requires the installed extension." style={{fontSize:11,color:'#c4ef63'}}>Canvas Web · Local</span>}<button aria-label="Projects" disabled={running||!ready} onClick={()=>{void refreshProjects();setProjectsOpen(!projectsOpen);}}>▦ Projects</button><input aria-label="Workflow name" value={wf.name} onChange={e=>setWf({...wf,name:e.target.value})}/><span className="connection-dot" title={saved?'Saved':'Unsaved'} style={{background:saved?'#41b785':'#c9a556'}}/></header>
 <div className="canvas-actions floating"><button title="Kiểm tra kết nối Flow & Muse" onClick={()=>void checkConnections()}>🔌 Kiểm tra kết nối</button><button title="Import JSON" disabled={running} onClick={()=>file.current?.click()}>↥</button><button title="Export workflow" onClick={exportJson}>⇩</button><button disabled={running} onClick={()=>{commit({...wf,nodes:wf.nodes.map(n=>({...n,data:{...n.data,status:'idle',result:undefined,error:undefined}}))});}}>↶ Reset</button><button className="save-button" onClick={()=>void save()}>▣ Save</button></div>
 <input ref={file} hidden type="file" accept="application/json" onChange={async e=>{try{const f=e.target.files?.[0];if(!f)return;const value=JSON.parse(await f.text());validateWorkflow(value);WorkflowEngine.getExecutionOrder(value);commit({...blank,...value,id:wf.id});if(value.execution)setExecution(prev=>({...prev,...value.execution}));setSelected(null);setNotice('Imported');}catch(error:any){setNotice(error.message);}e.target.value='';}}/>
 <input ref={bulkFiles} hidden data-aiws-start-image-picker type="file" accept="image/png,image/jpeg,image/webp" multiple onChange={async e=>{const files=e.target.files;if(!files?.length)return;try{await replaceStartImages(files);}catch(error:any){setNotice(error.message);}finally{e.target.value='';}}}/>
 <div className="canvas-tools floating">{[
 ['⧉','Copy selected nodes',()=>void copyNodes(),''],['▣','Paste nodes',()=>void pasteNodes(),''],['×','Delete selected nodes / connections (Delete)',removeSelection,'',!selection.length&&!edgeSelection.length&&!selected],['+','Add node (N)',()=>setCatalog(true),'accent'],['➤','Select mode',()=>setPan(false),!pan?'chosen':''],['✋','Pan mode',()=>setPan(true),pan?'chosen':''],['▤','Add note frame',()=>add('note_group'),''],['▧','Add media from library',()=>db.media.toArray().then(setLibrary),''],['⇧','Replace start images ('+getStartImageNodes(wf).length+')',()=>bulkFiles.current?.click(),'',getStartImageNodes(wf).length===0],[running?'■':'▷',running?'Stop after current node':'Run (Ctrl+Enter)',()=>running?(cancelRef.current=true):void run(),'run'],['↶','Undo (Ctrl+Z)',undo,''],['↷','Redo (Ctrl+Shift+Z)',redo,''],['⟳','Rescan images from Flow',()=>void scanFlow(false),''],['⌕','Scan more images at the end of Flow',()=>void scanFlow(true),''],['☷','Auto-layout nodes',()=>{try{commit(layoutNodes(wf));flow.fitView({padding:.2});}catch(e:any){setNotice(e.message);}},''],['A1/2','Agent 1 & Agent 2',()=>setAgentsOpen(v=>!v),''],['⚙','Workflow settings',()=>setSettings(true),'']
 ].map(([icon,title,fn,cls,disabled]:any)=><button key={title} title={title} aria-label={title} className={cls} disabled={Boolean(disabled)||(running&&!['Stop after current node','Agent 1 & Agent 2'].includes(title))} onClick={fn}>{icon}</button>)}</div>
 <ReactFlow onSelectionChange={({nodes,edges})=>{setSelection(nodes.map(n=>n.id));setEdgeSelection(edges.map(e=>e.id));}} nodes={wf.nodes.map(n=>({...n,data:{...n.data,onAction:act}})) as any} edges={wf.edges.map(e=>({...e,type:'deletable',data:{onRemove:()=>removeElements([],[e.id]),readOnly:running}}))} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
 onNodesChange={changes=>{const updates=changes.filter(c=>c.type!=='remove');if(updates.length)setGraph({...wfRef.current,nodes:applyNodeChanges(updates,wfRef.current.nodes as any) as any});}}
 onEdgesChange={changes=>{const updates=changes.filter(c=>c.type!=='remove');if(updates.length)setGraph({...wfRef.current,edges:applyEdgeChanges(updates,wfRef.current.edges)});}}
 onDelete={({nodes,edges})=>removeElements(nodes.map(n=>n.id),edges.map(e=>e.id))}
 onNodeDragStart={()=>{undoStack.current.push(clean(wfRef.current));redoStack.current=[];}}
 onConnect={params=>{if(runRef.current||params.source===params.target)return;const next={...wfRef.current,edges:addEdge(params,wfRef.current.edges)};try{WorkflowEngine.getExecutionOrder(next);commit(next);}catch(e:any){setNotice(e.message);}}}
 onEdgeClick={()=>{setSelected(null);setMenu(null);}} onEdgeContextMenu={(e,edge)=>{e.preventDefault();if(!runRef.current){setSelected(null);setSelection([]);setEdgeSelection([edge.id]);setGraph({...wfRef.current,nodes:wfRef.current.nodes.map(n=>({...n,selected:false})),edges:wfRef.current.edges.map(item=>({...item,selected:item.id===edge.id}))});}}}
 onNodeDoubleClick={(_,node)=>{setSelected(node.id);setMenu(null);}} onNodeContextMenu={(e,node)=>{e.preventDefault();setSelected(node.id);setMenu(node.id);}} onPaneClick={()=>{setMenu(null);setSelected(null);}}
 nodesDraggable={!running} nodesConnectable={!running} elementsSelectable={!running} panOnDrag={pan?[0,1,2]:[1,2]} selectionOnDrag={!pan} minZoom={.05} maxZoom={2} fitView fitViewOptions={{maxZoom:1,padding:.25}} deleteKeyCode={null}>
 <Background color={light?'#ddd':'#282828'} gap={24} size={1}/><MiniMap pannable zoomable nodeColor="#4a4a50" maskColor="#12121499" position="bottom-right"/><Controls position="bottom-right" showInteractive={false}/></ReactFlow>
 <button className="recenter floating" onClick={()=>flow.fitView({padding:.2})}>◎ Recenter</button>
 {agentsOpen&&<aside className="aiws-agent-panel"><button aria-label="Đóng bảng Agent" onClick={()=>setAgentsOpen(false)}>Đóng ×</button><AgentPanel/></aside>}
 {projectsOpen&&<div className="project-picker floating"><header><strong>Canvas projects</strong><button onClick={()=>setProjectsOpen(false)}>×</button></header><div className="project-buttons"><button className="accent" onClick={()=>void createProject()}>+ New project</button><button onClick={()=>void cloneProject()}>Duplicate project</button></div>{projects.map(project=><button key={project.id} className={'project-row '+(project.id===wf.id?'active':'')} onClick={()=>void switchProject(project.id)}><strong>{project.name||'Untitled'}</strong><small>{project.nodes.length} nodes · {new Date(project.updatedAt).toLocaleString()}</small></button>)}</div>}
 {notice&&<div role="status" className="canvas-notice" onClick={()=>setNotice('')}>{notice}</div>}
 {catalog&&<div className="catalog floating"><header><input autoFocus placeholder="Search nodes…" value={search} onChange={e=>setSearch(e.target.value)}/><button onClick={()=>setCatalog(false)}>×</button></header>{CATALOG.filter(c=>(c.label+' '+c.description).toLowerCase().includes(search.toLowerCase())).map(c=><button className="catalog-item" key={c.type} onClick={()=>add(c.type)}><strong>{c.label}</strong><small>{c.description}</small></button>)}<button className="catalog-item" onClick={()=>{commit({...localCanvasExample(),id:wf.id});setCatalog(false);flow.fitView({padding:.2,maxZoom:1});}}>Local processing example</button><button className="catalog-item" onClick={()=>{commit({...manicureBranch(),id:wf.id});setCatalog(false);flow.fitView({padding:.2});}}>Nail before/after template</button></div>}
 {current&&<NodeInspector key={current.id} node={current} readOnly={running} remove={()=>remove(current.id)} update={update} close={()=>setSelected(null)} run={()=>void run(current.id,false)} connections={wf.edges.filter(e=>e.target===current.id).map(e=>({...e,sourceLabel:wf.nodes.find(n=>n.id===e.source)?.data.label||e.source}))} moveEdge={(id:string,direction:number)=>{const edges=[...wf.edges];const index=edges.findIndex(e=>e.id===id);const siblings=edges.map((e,i)=>({e,i})).filter(({e})=>e.target===current.id);const rank=siblings.findIndex(({e})=>e.id===id);const other=siblings[rank+direction]?.i;if(other!==undefined){[edges[index],edges[other]]=[edges[other],edges[index]];commit({...wf,edges});}}} removeEdge={(id:string)=>removeElements([],[id])}/>}
 {menu&&<div className="node-menu floating">{[['Resume branch from here (keep completed inputs)',()=>void run(menu,false,true)],['Run node (reuse completed upstream)',()=>void run(menu,false)],['Run node + upstream (may regenerate)',()=>void run(menu,true)],['Reset node',()=>update({status:'idle',result:undefined,error:undefined})],['Copy @slug',()=>navigator.clipboard.writeText('@'+(current?.data.slug||''))],['Create branch',()=>commit(duplicateNodes(wf,[menu],true))],['Settings',()=>setSelected(menu)],['Copy selected nodes (Ctrl+C)',()=>void copyNodes()],['Paste nodes (Ctrl+V)',()=>void pasteNodes()],['Duplicate (Ctrl+D)',()=>commit(duplicateNodes(wf,[menu]))],['Delete node',()=>remove(menu)]].map(([title,fn]:any)=><button disabled={running} key={title} onClick={()=>{fn();setMenu(null);}}>{title}</button>)}</div>}
 {connOpen&&<aside className="settings-panel floating" style={{maxWidth:420}}>
  <h3>Kiểm tra kết nối {connStatus.checkedAt&&<small style={{fontWeight:400}}>({connStatus.checkedAt})</small>}</h3>
  {(['flow','muse'] as const).map(key=>{
    const s=(connStatus as any)[key];
    const name=key==='flow'?'Google Flow':'Muse (Spark 1.3)';
    const loginUrl=key==='flow'?'https://flow.google.com/':'https://muse.ai/thread/new';
    const code=String(s?.errorCode||'');
    const isBridge=/BRIDGE|EXTENSION_NOT_CONNECTED|EXTENSION_CONTEXT_INVALIDATED|RUNTIME_UNAVAILABLE/i.test(code)||/content script is not connected|EXTENSION_CONTEXT_INVALIDATED/i.test(String(s?.details||''));
    const isHomePage=/FLOW_HOME_PAGE/i.test(code)||/home page|trang chủ Flow/i.test(String(s?.details||''));
    const isNotSignedIn=/NOT_SIGNED_IN|AUTH_REQUIRED/i.test(code);
    const isNoTab=/TAB_NOT_FOUND/i.test(code);
    const label=!s?(connChecking?'Đang kiểm tra…':'Chưa kiểm tra')
      :s.ready&&s.authenticated?'Đã kết nối và sẵn sàng'
      :isBridge?'Extension/bridge chưa kết nối'
      :isNoTab?'Không tìm thấy tab'
      :isHomePage?'Đang ở trang chủ Flow — cần mở một Flow project'
      :isNotSignedIn?'Chưa đăng nhập'
      :s.authenticated?'Đã đăng nhập nhưng giao diện tạo video chưa sẵn sàng'
      :'Tab đã mở nhưng chưa sẵn sàng';
    return <div key={key} style={{padding:'8px 0',borderBottom:'1px solid rgba(255,255,255,.1)'}}>
      <div><strong>{name}:</strong> {label}</div>
      {s?.details&&<small style={{display:'block',opacity:.8}}>{s.details}</small>}
      {isBridge&&<small style={{display:'block',color:'#f59e0b'}}>Vào chrome://extensions, reload AI Workflow Studio rồi tải lại trang Canvas này.</small>}
      {key==='muse'&&!s?.ready&&<small style={{display:'block',color:'#f59e0b'}}>Mở Muse tại /thread/new, đăng nhập và chờ ô nhập sẵn sàng rồi kiểm tra lại.</small>}
      {(isNotSignedIn||isNoTab||isHomePage||key==='muse'&&!s?.ready)&&<button style={{marginTop:4}} onClick={()=>window.open(loginUrl,'_blank','noopener')}>{key==='muse'?'Mở Muse Spark 1.3':isHomePage?'Mở Google Flow':isNotSignedIn?'Mở trang đăng nhập Flow':'Mở trang Flow'}</button>}
    </div>;
  })}
  <div style={{display:'flex',gap:8,marginTop:10}}>
    <button disabled={connChecking} onClick={()=>void checkConnections()}>{connChecking?'Đang kiểm tra…':'Kiểm tra lại'}</button>
    <button onClick={()=>setConnOpen(false)}>Đóng</button>
  </div>
 </aside>}
 {settings&&<aside className="settings-panel floating"><h3>Workflow settings</h3><label>Description<textarea value={wf.description} onChange={e=>setWf({...wf,description:e.target.value})}/></label><h4>EXECUTION</h4><label>Delay between nodes (s)<input type="number" min="0" max="60" value={execution.delaySeconds} onChange={e=>setExecution({...execution,delaySeconds:Math.max(0,Math.min(60,Number(e.target.value)))})}/></label><label><input type="checkbox" checked={execution.stopOnError} onChange={e=>setExecution({...execution,stopOnError:e.target.checked})}/>Stop workflow if a node fails</label><label><input type="checkbox" checked={execution.parallel} onChange={e=>setExecution({...execution,parallel:e.target.checked})}/>Run independent branches in parallel</label><label>Retry local processing errors<input type="number" min="0" max="3" value={execution.retryCount} onChange={e=>setExecution({...execution,retryCount:Math.max(0,Math.min(3,Number(e.target.value)))})}/></label><label>Flow polling timeout (s)<input type="number" min="10" max="900" value={execution.timeoutSeconds} onChange={e=>setExecution({...execution,timeoutSeconds:Math.max(10,Math.min(900,Number(e.target.value)))})}/></label><p>Flow submissions stay sequential. If the exact prompt remains in the composer and Generate stays idle on two checks, Flow inputs are verified and one guarded resend is attempted. Ambiguous accepted submissions are never resent.</p><button onClick={()=>setSettings(false)}>Done</button></aside>}
 {library&&<div className="catalog floating"><header>Media library<button onClick={()=>setLibrary(null)}>×</button></header>{library.length===0?<p>No stored media. Upload an image from the Image/Video node.</p>:library.map(m=><button key={m.id} onClick={()=>{if(m.flowUrl){add('reference_media',m.name,{mediaUrl:m.flowUrl});setLibrary(null);return;}const r=new FileReader();r.onload=()=>{add('reference_media',m.name,{mediaUrl:r.result});setLibrary(null);};r.readAsDataURL(m.data);}}>{m.name}</button>)}</div>}
 </div>;
}

