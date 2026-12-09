// @vitest-environment happy-dom
import {it,expect,vi,afterEach} from 'vitest';
import {GoogleFlowDOMDriver} from '../src/content/index';
import {FlowV2Driver} from '../src/providers/flow/flowV2Driver';
afterEach(()=>{vi.restoreAllMocks();document.body.innerHTML='';});
it('confirms only the newly created matching tile and uses form submission once',async()=>{
 document.body.innerHTML='<form><button type="submit">Generate</button></form><flow-grid-tile-container>my prompt</flow-grid-tile-container>';
 const tracker={prompt:'my prompt',mediaType:'Image',baselineTiles:new Set(document.querySelectorAll('flow-grid-tile-container'))};
 const form=document.querySelector('form')!;const submit=vi.spyOn(form,'requestSubmit').mockImplementation(()=>{const tile=document.createElement('flow-grid-tile-container');tile.textContent='20%my prompt';document.body.append(tile);});
 await GoogleFlowDOMDriver.submitAndConfirm(document.querySelector('button')!,tracker);expect(submit).toHaveBeenCalledTimes(1);expect((tracker as any).tile).not.toBe([...tracker.baselineTiles][0]);
});
it('does not accept old media as submission acknowledgement or automatically retry',async()=>{
 document.body.innerHTML='<button>Generate</button><flow-grid-tile-container>my prompt</flow-grid-tile-container>';
 const tracker={prompt:'my prompt',mediaType:'Image',baselineTiles:new Set(document.querySelectorAll('flow-grid-tile-container'))};
 const click=vi.spyOn(document.querySelector('button')!,'click').mockImplementation(()=>{});
 const wait=FlowV2Driver.wait.bind(FlowV2Driver);vi.spyOn(FlowV2Driver,'wait').mockImplementation((read,description)=>wait(read,description,110));
 await expect(GoogleFlowDOMDriver.submitAndConfirm(document.querySelector('button')!,tracker)).resolves.toBeUndefined();
 expect((tracker as any).submissionAck).toBe('unconfirmed');
 expect((tracker as any).tile).toBeUndefined();
 expect(click).toHaveBeenCalledTimes(1);
});
it('keeps a trusted submission in polling when Flow delays its result tile',async()=>{
 document.body.innerHTML='<flow-base-prompt-box><button aria-label="Bắt đầu tạo">arrow_forward</button></flow-base-prompt-box>';
 const button=document.querySelector('button')!,activate=vi.fn(async()=>{});
 vi.spyOn(FlowV2Driver,'wait').mockRejectedValue(new Error('FLOW_TIMEOUT: submission acknowledgement (no automatic retry)'));
 await expect(GoogleFlowDOMDriver.submitAndConfirm(button,{prompt:'my prompt',mediaType:'Image',baselineTiles:new Set()},activate)).resolves.toBeUndefined();
 expect(activate).toHaveBeenCalledTimes(1);
});
it('marks a Flow click as definitely not accepted only when the prompt and send control stay unchanged',async()=>{
 document.body.innerHTML='<flow-base-prompt-box><div contenteditable="true" role="textbox" data-slate-editor="true">my prompt</div><button aria-label="Generate">arrow_forward</button></flow-base-prompt-box>';
 const button=document.querySelector('button')!;
 vi.spyOn(FlowV2Driver,'wait').mockRejectedValue(new Error('FLOW_TIMEOUT: submission acknowledgement'));
 await expect(GoogleFlowDOMDriver.submitAndConfirm(button,{prompt:'my prompt',mediaType:'Image',baselineTiles:new Set(),expectedReferenceCount:0,expectedFrames:{first:false,last:false}},async()=>{})).rejects.toThrow('FLOW_SUBMISSION_NOT_ACCEPTED');
});
it('uses the page activation callback once without a second local click',async()=>{
 document.body.innerHTML='<button>Generate</button>';const button=document.querySelector('button')!;
 const local=vi.spyOn(button,'click');const activate=vi.fn(async()=>{const tile=document.createElement('flow-grid-tile-container');tile.textContent='my prompt';document.body.append(tile);});
 await GoogleFlowDOMDriver.submitAndConfirm(button,{prompt:'my prompt',mediaType:'Image',baselineTiles:new Set()},activate);expect(activate).toHaveBeenCalledTimes(1);expect(local).not.toHaveBeenCalled();
});
it('chooses the visible enabled localized Generate control over a hidden duplicate',()=>{
 document.body.innerHTML='<flow-base-prompt-box><button aria-label="Bắt đầu tạo" hidden disabled>arrow_forward</button><button aria-label="Bắt đầu tạo">arrow_forward</button><button aria-label="Thêm thành phần">add</button></flow-base-prompt-box>';
 expect(GoogleFlowDOMDriver.findSubmitButton()).toBe(document.querySelectorAll('button')[1]);
});
it('acknowledges an accepted request when Flow disables Generate before the result tile appears',async()=>{
 document.body.innerHTML='<flow-base-prompt-box><button aria-label="Bắt đầu tạo">arrow_forward</button></flow-base-prompt-box>';
 const button=document.querySelector('button')!;const tracker={prompt:'a complete nail prompt',mediaType:'Image',baselineTiles:new Set()};
 const activate=vi.fn(async()=>{button.disabled=true;});
 await GoogleFlowDOMDriver.submitAndConfirm(button,tracker,activate);expect(activate).toHaveBeenCalledTimes(1);expect((tracker as any).tile).toBeUndefined();
});
