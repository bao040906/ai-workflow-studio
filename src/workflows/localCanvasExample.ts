import type {WorkflowDefinition} from './types';
export function localCanvasExample():WorkflowDefinition{
 const node=(id:string,type:any,x:number,y:number,config:any)=>({id,type:'universal',position:{x,y},data:{type,label:id,enabled:true,config}});
 const edge=(source:string,target:string,targetHandle='input',sourceHandle='output')=>({id:source+'-'+target,source,target,targetHandle,sourceHandle});
 return {id:'local-example',name:'Local processing example',description:'No provider credentials required. Text → Extract → Condition → Wait → Output.',version:1,nodes:[node('Text','text',0,0,{text:'prefix {{CANVAS_OK}} suffix'}),node('Extract','text_extract',400,0,{mode:'marker',markerStart:'{{',markerEnd:'}}'}),node('Condition','condition',800,0,{operator:'equals',valueB:'CANVAS_OK'}),node('Wait','wait',1200,0,{seconds:0.1}),node('Result','output',1600,0,{}),node('False branch','output',1200,400,{})],edges:[edge('Text','Extract','text'),edge('Extract','Condition'),edge('Condition','Wait','input','true'),edge('Wait','Result'),edge('Condition','False branch','input','false')]};
}
