import type {WorkflowDefinition,WorkflowNodeType} from './types';
export function manicureBranch(videoProvider:'flow_generate'|'muse'='flow_generate'):WorkflowDefinition {
 const node=(id:string,type:WorkflowNodeType,label:string,x:number,y:number,config:any)=>({id,type:'universal',position:{x,y},data:{type,label,enabled:true,config}});
 const nodes=[
 node('reference','reference_media','Upload nail reference',0,0,{}),
 node('designPrompt','text','Design prompt',0,440,{text:'Using the reference nail design, create a photorealistic macro photograph of exactly one adult finger wearing that exact design. Preserve nail shape and decorations. Vertical 9:16. No text.'}),
 node('design','flow_generate','Finished nail image',400,0,{mediaType:'Image',model:'current-image',thinkingLevel:'current',ratio:'9:16',quantity:1}),
 node('beforePrompt','text','Before prompt',400,440,{text:'Create a matching BEFORE manicure image of the exact same finger. Keep the complete long nail and any existing nail extension attached. Remove only polish and decorations, never the extension or free edge. Preserve the exact tip shape, nail silhouette, length, width, curvature, skin, camera, lighting and background. No short rounded natural nail. No text.'}),
 node('before','flow_generate','Natural nail image',800,0,{mediaType:'Image',model:'current-image',thinkingLevel:'current',ratio:'9:16',quantity:1}),
 node('videoPrompt','text','Video prompt',800,440,{text:'One continuous static macro shot: apply the final reference nail design progressively onto the natural nail. Base, effects, artwork, decorations, then beauty reveal. Keep finger anatomy, nail shape, background and lighting fixed. No text.'}),
 node('video',videoProvider,videoProvider==='muse'?'Muse video (driver unavailable)':'Flow first/last video',1200,0,{mediaType:'Video',model:videoProvider==='muse'?'spark-1.3':'current-video',ratio:'9:16',autoDownload:false,duration:videoProvider==='muse'?'20s':'default'}),
 node('out','output','Result',1600,0,{})];
 const edge=(source:string,target:string,targetHandle:string)=>({id:source+'-'+target+'-'+targetHandle,source,sourceHandle:'output',target,targetHandle});
 return {id:'manicure-'+videoProvider,name:'Nail before/after — '+videoProvider,description:'Two dependent Flow images, then video. Flow variant uses explicit first/last frames; Muse reference inputs do not establish frame order.',version:1,nodes,edges:[edge('reference','design','ref_media'),edge('designPrompt','design','prompt'),edge('design','before','ref_media'),edge('beforePrompt','before','prompt'),edge('videoPrompt','video','prompt'),edge('before','video',videoProvider==='muse'?'ref_media':'first_frame'),edge('design','video',videoProvider==='muse'?'ref_media':'last_frame'),edge('video','out','input')]};
}
