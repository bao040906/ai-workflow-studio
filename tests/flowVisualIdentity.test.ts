// @vitest-environment happy-dom
import {it,expect,vi,afterEach} from 'vitest';
import {FlowV2Driver} from '../src/providers/flow/flowV2Driver';
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();});
it('accepts different signed URLs only when decoded pixels match',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,blob:async()=>new Blob(['test'],{type:'image/png'})})));
 vi.stubGlobal('createImageBitmap',vi.fn(async()=>({width:512,height:512,close:vi.fn()})));
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockImplementation(()=>({drawImage:vi.fn(),getImageData:()=>({data:new Uint8ClampedArray(64*64*4).fill(120)})}) as any);
 expect(await FlowV2Driver.sameImagePixels('https://flow.google.com/asb/one','https://flow.google.com/asb/two')).toBe(true);
});
it('rejects a different image behind a same-named asset',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>({ok:true,blob:async()=>new Blob(['test'],{type:'image/png'})})));
 vi.stubGlobal('createImageBitmap',vi.fn(async()=>({width:512,height:512,close:vi.fn()})));
 let index=0;
 vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockImplementation(()=>{const value=index++?200:20;return {drawImage:vi.fn(),getImageData:()=>({data:new Uint8ClampedArray(64*64*4).fill(value)})} as any;});
 expect(await FlowV2Driver.sameImagePixels('https://flow.google.com/asb/one','https://flow.google.com/asb/two')).toBe(false);
});
