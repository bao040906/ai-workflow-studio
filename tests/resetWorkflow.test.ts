import { afterEach, expect, it, vi } from 'vitest';
import { resetWorkflow } from '../src/workflows/resetWorkflow';
import { FlowAdapter } from '../src/providers/flowAdapter';

afterEach(() => vi.unstubAllGlobals());
it('resets execution and rebinds all Flow nodes without changing prompts, references or layout', () => {
  const workflow: any = { id:'canvas', nodes:[{id:'flow',position:{x:20,y:40},data:{type:'flow_generate',status:'failed',error:'PROVIDER_TAB_CHANGED',result:'old',progress:50,config:{prompt:'keep',projectId:'old',tabId:1,executionHandle:{old:true},mediaType:'Image'}}},{id:'ref',data:{type:'reference_media',config:{mediaUrl:'data:image/png;base64,abc'},status:'completed'}}],edges:[{source:'ref',target:'flow'}] };
  const reset = resetWorkflow(workflow, {tabId:9,projectId:'new'});
  expect(reset.nodes[0].data).toMatchObject({status:'idle',config:{prompt:'keep',projectId:'new',tabId:9}});
  expect(reset.nodes[0].data.result).toBeUndefined();
  expect(reset.nodes[0].data.config.executionHandle).toBeUndefined();
  expect(reset.nodes[0].position).toEqual({x:20,y:40});
  expect(reset.nodes[1].data.config.mediaUrl).toContain('base64,abc');
  expect(reset.edges).toEqual(workflow.edges);
  expect(workflow.nodes[0].data.config.projectId).toBe('old');
  const disconnected = resetWorkflow(workflow);
  expect(disconnected.nodes[0].data.config.projectId).toBeUndefined();
  expect(disconnected.nodes[0].data.config.tabId).toBeUndefined();
});
it('Reset selects and activates the most recently used open project instead of a stale binding', async () => {
  const live = {id:9,url:'https://flow.google.com/project/new',windowId:2,active:true,status:'complete',lastAccessed:300};
  const send = vi.fn().mockResolvedValue({projectId:'new',editorPresent:true});
  const update = vi.fn().mockResolvedValue(live);
  vi.stubGlobal('chrome',{runtime:{},tabs:{query:vi.fn().mockResolvedValue([{id:1,url:'https://flow.google.com/project/old',lastAccessed:100},live]),get:vi.fn().mockResolvedValue(live),update,sendMessage:send},windows:{update:vi.fn()},scripting:{executeScript:vi.fn().mockResolvedValue([{result:{visible:true,ready:true}}])}});
  const result = await new FlowAdapter().getStatus({rebind:true,projectId:'obsolete',tabId:99});
  expect(result).toMatchObject({ready:true,projectId:'new',tabId:9});
  expect(update).toHaveBeenCalledWith(9,{active:true});
  expect(send).toHaveBeenCalledWith(9,{action:'RESET_FLOW_CONTEXT'});
  expect(send).not.toHaveBeenCalledWith(expect.anything(),expect.objectContaining({action:'SUBMIT_FLOW_PROMPT'}));
});
it('Reset never activates a home page or silently reuses an old project when no project is open', async () => {
  const update=vi.fn(); vi.stubGlobal('chrome',{tabs:{query:vi.fn().mockResolvedValue([{id:1,url:'https://flow.google.com/'}]),update}});
  expect((await new FlowAdapter().getStatus({rebind:true})).ready).toBe(false);
  expect(update).not.toHaveBeenCalled();
});
