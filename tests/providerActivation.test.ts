import {it,expect,vi,afterEach} from 'vitest';
import {activateProviderTab} from '../src/providers/activateProviderTab';
import {isFlowExportToken} from '../src/providers/flow/exportToken';
afterEach(()=>vi.unstubAllGlobals());
it('activates the exact provider tab and window before accepting visibility',async()=>{
 const update=vi.fn().mockResolvedValue({}),focus=vi.fn().mockResolvedValue({});
 const inspect=vi.fn().mockResolvedValue([{result:{visible:true,ready:true}}]);
 vi.stubGlobal('chrome',{tabs:{get:vi.fn().mockResolvedValue({url:'https://flow.google.com/project/p',windowId:9,active:true,status:'complete'}),update},windows:{update:focus},scripting:{executeScript:inspect}});
 await activateProviderTab(17,'flow','p');
 expect(update).toHaveBeenCalledWith(17,{active:true});
 expect(focus).toHaveBeenCalledWith(9,{focused:true});
 expect(inspect).toHaveBeenCalledWith(expect.objectContaining({target:{tabId:17}}));
});
it('refuses to activate a different project',async()=>{
 const update=vi.fn();
 vi.stubGlobal('chrome',{tabs:{get:vi.fn().mockResolvedValue({url:'https://flow.google.com/project/other'}),update}});
 await expect(activateProviderTab(17,'flow','p')).rejects.toThrow('PROVIDER_TAB_CHANGED');
 expect(update).not.toHaveBeenCalled();
});
it('accepts current and legacy export tokens without accepting selector text',()=>{
 expect(isFlowExportToken('flow_flow_wf_node_123_item_node_123')).toBe(true);
 expect(isFlowExportToken('snap_job_item_123')).toBe(true);
 for(const value of ['',null,'other_token','flow_abc\"]','flow_abc/def','flow_'+'x'.repeat(513)])expect(isFlowExportToken(value)).toBe(false);
});
