import {describe,it,expect} from 'vitest';
import {removeCanvasElements} from '../src/workflows/canvasDeletion';
import type {WorkflowDefinition} from '../src/workflows/types';

function fixture():WorkflowDefinition{
 return {id:'delete-test',name:'Delete test',description:'',version:1,
  nodes:['a','b','c','d'].map((id,i)=>({id,type:'universal',position:{x:i*350,y:0},data:{label:id,type:'text',config:{text:id}}})),
  edges:[{id:'ab',source:'a',target:'b'},{id:'bc',source:'b',target:'c'},{id:'ad',source:'a',target:'d'}]};
}
describe('Canvas deletion',()=>{
 it('disconnects a mistaken edge without deleting either node or the other connections',()=>{
  const original=fixture(),next=removeCanvasElements(original,[],['ab']);
  expect(next.nodes).toStrictEqual(original.nodes);expect(next.edges.map(e=>e.id)).toEqual(['bc','ad']);expect(original.edges).toHaveLength(3);
 });
 it('deletes a node and every incoming/outgoing connection in one immutable edit',()=>{
  const original=fixture(),next=removeCanvasElements(original,['b']);
  expect(next.nodes.map(n=>n.id)).toEqual(['a','c','d']);expect(next.edges.map(e=>e.id)).toEqual(['ad']);
  // A single history snapshot restores the complete connected graph.
  expect(original.nodes).toHaveLength(4);expect(original.edges).toHaveLength(3);
 });
 it('deletes a mixed selection and preserves unrelated nodes',()=>{
  const next=removeCanvasElements(fixture(),['b','c'],['ad']);
  expect(next.nodes.map(n=>n.id)).toEqual(['a','d']);expect(next.edges).toEqual([]);
 });
 it('does not create an edit for an empty or stale selection',()=>{
  const original=fixture();expect(removeCanvasElements(original)).toBe(original);expect(removeCanvasElements(original,['missing'],['missing'])).toBe(original);
 });
 it('does not resurrect nodes when a later deletion uses the updated graph',()=>{
  const first=removeCanvasElements(fixture(),['b']);const next=removeCanvasElements(first,[],['ad']);
  expect(next.nodes.map(n=>n.id)).toEqual(['a','c','d']);expect(next.edges).toEqual([]);
 });
});
