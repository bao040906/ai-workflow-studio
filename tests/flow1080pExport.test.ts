// @vitest-environment happy-dom
import {it,expect,afterEach} from 'vitest';
import {exportFlowVideoInPage} from '../src/providers/flow/exportVideo';
afterEach(()=>{document.body.innerHTML='';});
function fixture(disabled=false){window.location.href='https://flow.google.com/project/p';document.body.innerHTML='<flow-grid-tile-container data-aiws-export="test"><flow-video-tile><img class="thumbnail"></flow-video-tile><button aria-label="Tuỳ chọn khác">more</button></flow-grid-tile-container>';
 Object.defineProperty(document.querySelector('img')!,'naturalWidth',{value:1080,configurable:true});
 let selected='';document.querySelector('button')!.onclick=()=>{const d=document.createElement('button');d.setAttribute('role','menuitem');d.textContent='downloadTải xuống';d.onclick=()=>{for(const text of ['720p Kích thước gốc','1080p Đã tăng độ phân giải']){const q=document.createElement('button');q.setAttribute('role','menuitem');q.textContent=text;if(disabled&&text.startsWith('1080p'))q.setAttribute('aria-disabled','true');q.onclick=()=>{selected=text};document.body.append(q);}};document.body.append(d);};return()=>selected;}
it('requests the 1080p upscaled export instead of the 720p original',async()=>{const selected=fixture();expect(await exportFlowVideoInPage('test')).toEqual({attempted:true,requestedResolution:'1080p'});expect(selected()).toBe('1080p Đã tăng độ phân giải');});
it('downloads the highest enabled quality when upscale is unavailable and reports it accurately',async()=>{const selected=fixture(true);expect(await exportFlowVideoInPage('test')).toEqual({attempted:true,requestedResolution:'720p'});expect(selected()).toBe('720p Kích thước gốc');});
it('supports the live 360p original while ignoring locked 720p and GIF',async()=>{
 const selected=fixture(true);
 const download=document.querySelector('button')!;
 download.onclick=()=>{document.body.insertAdjacentHTML('beforeend','<button role="menuitem">downloadTải xuống</button>');const menu=document.querySelector('[role=menuitem]') as HTMLButtonElement;menu.onclick=()=>document.body.insertAdjacentHTML('beforeend','<button role="menuitem">270p Ảnh GIF động</button><button role="menuitem">360p Kích thước gốc</button><button role="menuitem" aria-disabled="true">720p Đã tăng độ phân giải</button>');};
 expect(await exportFlowVideoInPage('test',true)).toEqual({attempted:false,nativeChoiceReady:true,requestedResolution:'360p'});
 expect(selected()).toBe('');
});
it('keeps the export target tied to the stable video tile for native input',async()=>{const selected=fixture();expect(await exportFlowVideoInPage('test',true)).toEqual({attempted:false,nativeChoiceReady:true,requestedResolution:'1080p'});expect(selected()).toBe('');expect(document.querySelector('flow-grid-tile-container')?.getAttribute('data-aiws-export')).toBe('test');expect(document.querySelector('[data-aiws-export-choice]')).toBeNull();});
it('waits while Flow still renders the video, even if a thumbnail is present',async()=>{fixture();document.querySelector('flow-video-tile')!.append(document.createElement('flow-pending-tile'));await expect(exportFlowVideoInPage('test')).rejects.toThrow('FLOW_VIDEO_NOT_READY');});
