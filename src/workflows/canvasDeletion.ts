import type {WorkflowDefinition} from './types';

// Removing nodes and their incident connections is one edit, including for undo.
export function removeCanvasElements(workflow:WorkflowDefinition,nodeIds:readonly string[]=[],edgeIds:readonly string[]=[]):WorkflowDefinition{
 const nodesToRemove=new Set(nodeIds),edgesToRemove=new Set(edgeIds);
 const nodes=workflow.nodes.filter(node=>!nodesToRemove.has(node.id));
 const edges=workflow.edges.filter(edge=>!edgesToRemove.has(edge.id)&&!nodesToRemove.has(edge.source)&&!nodesToRemove.has(edge.target));
 return nodes.length===workflow.nodes.length&&edges.length===workflow.edges.length?workflow:{...workflow,nodes,edges};
}
