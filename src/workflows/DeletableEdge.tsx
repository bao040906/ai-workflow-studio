import React from 'react';
import {BaseEdge,EdgeLabelRenderer,getBezierPath,type EdgeProps} from '@xyflow/react';

export function DeletableEdge(props:EdgeProps){
 const [path,x,y]=getBezierPath(props);
 const data=props.data as {onRemove?:()=>void;readOnly?:boolean}|undefined;
 return <>
  <BaseEdge id={props.id} path={path} markerEnd={props.markerEnd} markerStart={props.markerStart} style={props.style} interactionWidth={24}/>
  {props.selected&&!data?.readOnly&&<EdgeLabelRenderer>
   <button className="edge-delete nodrag nopan" aria-label="Delete connection" title="Delete connection" style={{transform:`translate(-50%, -50%) translate(${x}px, ${y}px)`}} onClick={event=>{event.stopPropagation();data?.onRemove?.();}}>×</button>
  </EdgeLabelRenderer>}
 </>;
}
