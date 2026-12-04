import {db} from '../storage/db';
import type {WorkflowDefinition} from './types';
import {validateWorkflow} from './canvasModel';
export const DEFAULT_EXECUTION={delaySeconds:0,stopOnError:false,parallel:false,retryCount:0,timeoutSeconds:600};
export function newCanvasProject(name='Untitled project'):WorkflowDefinition{return {id:'canvas_'+crypto.randomUUID(),name,description:'',version:1,nodes:[],edges:[],execution:{...DEFAULT_EXECUTION}};}
const pendingSaves=new Map<string,Promise<void>>();
export function saveCanvasProject(wf:WorkflowDefinition):Promise<void>{
 validateWorkflow(wf);const snapshot=JSON.parse(JSON.stringify(wf,(_key,value)=>typeof value==='function'?undefined:value));
 const pending=(pendingSaves.get(wf.id)||Promise.resolve()).catch(()=>{}).then(()=>db.transaction('rw',db.workflows,async()=>{
   const old=await db.workflows.get(snapshot.id);const now=Date.now();await db.workflows.put({...snapshot,createdAt:old?.createdAt||now,updatedAt:now});
 }));
 pendingSaves.set(wf.id,pending);return pending.finally(()=>{if(pendingSaves.get(wf.id)===pending)pendingSaves.delete(wf.id);});
}
export async function listCanvasProjects(){
 const rows=await db.workflows.toArray();return rows.filter(row=>{try{validateWorkflow(row);return !row.isTemplate;}catch{return false;}}).sort((a,b)=>b.updatedAt-a.updatedAt);
}
export async function cloneCanvasProject(wf:WorkflowDefinition){const clean=structuredClone(wf);clean.nodes=clean.nodes.map(n=>({...n,data:{...n.data,status:'idle',result:undefined,error:undefined,progress:undefined}}));const next={...clean,id:'canvas_'+crypto.randomUUID(),name:wf.name+' (copy)'};await saveCanvasProject(next);return next;}
