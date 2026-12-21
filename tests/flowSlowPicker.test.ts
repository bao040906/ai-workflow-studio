// @vitest-environment happy-dom
import {afterEach,it,expect,vi} from 'vitest';
import {FlowV2Driver as D} from '../src/providers/flow/flowV2Driver';
afterEach(()=>{vi.restoreAllMocks();vi.useRealTimers();document.body.innerHTML='';});
it('waits for the replacement result to remain stable after delayed rendering',async()=>{
 vi.useFakeTimers();let result:HTMLElement|undefined=document.createElement('button');
 const stale=result;const pending=D.waitStable(()=>result,'slow search',5000);
 await vi.advanceTimersByTimeAsync(500);result=undefined;
 await vi.advanceTimersByTimeAsync(300);result=document.createElement('button');const current=result;
 await vi.advanceTimersByTimeAsync(1200);
 expect(await pending).toBe(current);expect(current).not.toBe(stale);
});
it('removes a wrong end frame through its explicit control and preserves start',async()=>{
 document.body.innerHTML='<flow-base-prompt-box><div class="frame-trigger"><img src="first.png"></div><div class="frame-trigger"><img src="wrong.png"><button aria-label="Remove end frame">x</button></div></flow-base-prompt-box>';
 const start=document.querySelector('img');const end=document.querySelectorAll('.frame-trigger')[1];
 end.querySelector('button')!.addEventListener('click',()=>end.querySelector('img')!.remove());
 vi.spyOn(D,'pause').mockResolvedValue();await D.removeStaleFrame('last');
 expect(document.querySelector('img')).toBe(start);expect(end.querySelector('img')).toBeNull();
});
it('never uses a preview button to clear a frame without an explicit remove action',async()=>{
 document.body.innerHTML='<flow-base-prompt-box><div class="frame-trigger"></div><div class="frame-trigger"><img src="wrong.png"><button aria-label="Preview image">Preview</button></div></flow-base-prompt-box>';
 const click=vi.spyOn(document.querySelector('button')!,'click');
 await expect(D.removeStaleFrame('last')).rejects.toThrow('FLOW_FRAME_MISMATCH');expect(click).not.toHaveBeenCalled();
});
it('attaches the exact second image despite delayed search and a replaced thumbnail',async()=>{
 const firstUrl='https://flow.google.com/asb/natural',lastUrl='https://flow.google.com/asb/finished';
 document.body.innerHTML=`<flow-base-prompt-box><div class="frame-trigger"><img src="${firstUrl}"></div><div class="frame-trigger"></div></flow-base-prompt-box>`;
 const start=document.querySelector('img');const end=document.querySelectorAll('.frame-trigger')[1];let clicks=0;
 vi.spyOn(D,'pause').mockResolvedValue();vi.spyOn(D,'findFlowLibraryName').mockReturnValue('finished.png');
 vi.spyOn(D,'openPicker').mockImplementation(async()=>{
   const overlay=document.createElement('section');overlay.innerHTML='<input aria-label="Search assets">';document.body.append(overlay);
   const option=document.createElement('button');option.setAttribute('role','option');option.innerHTML=`<span class="asset-title">finished.png</span><img src="${lastUrl}">`;
   option.onclick=()=>{clicks++;const loading=document.createElement('img');loading.src=firstUrl;end.append(loading);overlay.remove();
     setTimeout(()=>{const loaded=document.createElement('img');loaded.src=lastUrl;Object.defineProperty(loaded,'complete',{value:true});Object.defineProperty(loaded,'naturalWidth',{value:512});loading.replaceWith(loaded);},400);};
   setTimeout(()=>overlay.append(option),350);
 });
 const upload=vi.fn();const result=await D.attach({id:'last',name:'finished.png',url:lastUrl},'last',upload);
 expect(result.src).toBe(lastUrl);expect(start!.getAttribute('src')).toBe(firstUrl);expect(clicks).toBe(1);expect(upload).not.toHaveBeenCalled();
});
