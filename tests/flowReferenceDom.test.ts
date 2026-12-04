// @vitest-environment happy-dom
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {FlowV2Driver} from '../src/providers/flow/flowV2Driver';
import {attachFlowFileInPage, type FlowWireImage} from '../src/providers/flow/mediaTransport';
const file:FlowWireImage={id:'first',name:'ai-studio-start.png',mimeType:'image/png',base64:btoa('png-test-bytes')};
let received:File[]=[];
function picker(slot:string){
 const overlay=document.createElement('section');overlay.className='picker';overlay.innerHTML='<input aria-label="Search assets"><div role="listbox"></div><button>Upload media</button><button>Add to prompt</button>';
 document.body.append(overlay);
 overlay.querySelectorAll('button')[0].onclick=()=>{
  const input=document.createElement('input');input.type='file';
  input.onchange=()=>{received.push(input.files![0]);const b=document.createElement('button');b.setAttribute('role','option');b.textContent=input.files![0].name;overlay.querySelector('[role=listbox]')!.append(b);};input.click();
 };
 overlay.querySelectorAll('button')[1].onclick=()=>{
  const chip=document.createElement('flow-image-ingredient-chip');const img=document.createElement('img');img.src='https://flow.google.com/asb/uploaded-'+slot;
  Object.defineProperty(img,'complete',{value:true});Object.defineProperty(img,'naturalWidth',{value:320});chip.append(img);
  const container=slot==='reference'?document.querySelector('flow-ingredient-bar')!:document.querySelectorAll('.frame-trigger')[slot==='first'?0:1];container.append(chip);container.querySelector('.empty-chip')?.remove();overlay.remove();
 };
}
beforeEach(()=>{
 const originalWait=FlowV2Driver.wait.bind(FlowV2Driver);vi.spyOn(FlowV2Driver,'wait').mockImplementation((read,description)=>originalWait(read,description,1000));
 received=[];window.location.href='https://flow.google.com/project/test-project';
 document.body.innerHTML='<flow-base-prompt-box><flow-ingredient-bar><div class="frame-trigger"><button class="empty-chip">Start</button></div><div class="frame-trigger"><button class="empty-chip">End</button></div></flow-ingredient-bar><div contenteditable="true" role="textbox"></div><button>Settings trigger</button><button>Add to prompt</button></flow-base-prompt-box>';
 document.querySelectorAll('.empty-chip').forEach((b,i)=>(b as HTMLElement).onclick=()=>picker(i===0?'first':'last'));
 const buttons=FlowV2Driver.buttons(FlowV2Driver.composer());buttons.find(b=>b.textContent==='Add to prompt')!.onclick=()=>picker('reference');
 buttons.find(b=>b.textContent==='Settings trigger')!.onclick=()=>{
  const existing=document.querySelector('.settings');if(existing){existing.remove();return;}
  const panel=document.createElement('div');panel.className='settings';
  for(const name of ['Image','Video','Frames','Ingredients','16:9','9:16','x1','x2']){const b=document.createElement('button');b.textContent=name;b.setAttribute('role','radio');b.setAttribute('aria-checked','false');b.onclick=()=>b.setAttribute('aria-checked','true');panel.append(b);}document.body.append(panel);
 };
});
afterEach(()=>vi.restoreAllMocks());
it('first and last frames use separate slots and receive actual File bytes via detached native input',async()=>{
 const before=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'click');
 const attached=await FlowV2Driver.prepare({mediaType:'Video',model:'current-video',ratio:'16:9',duration:'default',frames:{firstFrame:file,lastFrame:{...file,name:'ai-studio-end.png',id:'last'}}},attachFlowFileInPage);
 expect(attached.map(r=>r.slot)).toEqual(['first','last']);
 expect(received.map(r=>r.name)).toEqual(['ai-studio-start.png','ai-studio-end.png']);
 expect(await received[0].text()).toBe('png-test-bytes');
 expect(document.querySelectorAll('.frame-trigger img')).toHaveLength(2);
 expect(Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'click')).toEqual(before);
});
it('refuses video submission when a frame disappears or Flow marks it invalid after attachment',async()=>{
 const request={frames:{firstFrame:file,lastFrame:{...file,id:'last'}}};
 await FlowV2Driver.prepare({mediaType:'Video',model:'current-video',ratio:'16:9',duration:'default',...request},attachFlowFileInPage);
 FlowV2Driver.assertFramesReady(request);
 document.querySelectorAll('.frame-trigger')[0].querySelector('img')!.remove();
 expect(()=>FlowV2Driver.assertFramesReady(request)).toThrow('FLOW_FRAME_NOT_READY: firstFrame');
 const chip=document.querySelectorAll('.frame-trigger')[1];const alert=document.createElement('span');alert.setAttribute('role','alert');chip.append(alert);
 expect(()=>FlowV2Driver.assertFramesReady({frames:{lastFrame:file}})).toThrow('FLOW_FRAME_NOT_READY: lastFrame');
});
it('ingredient references are added sequentially and configuration readback is checked',async()=>{
 const attached=await FlowV2Driver.prepare({mediaType:'Image',model:'current-image',ratio:'9:16',refMedia:[file,{...file,name:'second.png'}]},attachFlowFileInPage);
 expect(attached).toHaveLength(2);expect(received).toHaveLength(2);expect(FlowV2Driver.images()).toHaveLength(2);
});
it('never overwrites an occupied user draft',async()=>{
 const chip=document.createElement('flow-image-ingredient-chip');chip.append(document.createElement('img'));document.querySelector('flow-ingredient-bar')!.append(chip);
 await expect(FlowV2Driver.prepare({mediaType:'Video'},attachFlowFileInPage)).rejects.toThrow('FLOW_DRAFT_NOT_EMPTY');expect(received).toHaveLength(0);
});
it('resumes the same Flow draft without attaching a duplicate reference',async()=>{
 const prompt='Create a macro nail image';
 document.querySelector('[contenteditable=true]')!.textContent=prompt;
 const chip=document.createElement('flow-image-ingredient-chip');
 const image=document.createElement('img');
 Object.defineProperty(image,'complete',{value:true});
 Object.defineProperty(image,'naturalWidth',{value:320});
 chip.append(image);document.querySelector('flow-ingredient-bar')!.append(chip);
 const attached=await FlowV2Driver.prepare({mediaType:'Image',model:'current-image',ratio:'9:16',prompt,refMedia:[file]},attachFlowFileInPage);
 expect(attached).toHaveLength(0);
 expect(FlowV2Driver.images()).toHaveLength(1);
 expect(received).toHaveLength(0);
 await expect(FlowV2Driver.prepare({mediaType:'Image',prompt:'A different task',refMedia:[file]},attachFlowFileInPage)).rejects.toThrow('FLOW_DRAFT_NOT_EMPTY');
});
it('unsupported named model fails before uploading',async()=>{
 await expect(FlowV2Driver.prepare({mediaType:'Image',model:'unverified-model',refMedia:[file]},attachFlowFileInPage)).rejects.toThrow('CAPABILITY_UNAVAILABLE');expect(received).toHaveLength(0);
});
it('opens the observed Vietnamese empty CDK asset picker without any listbox',async()=>{
 const trigger=FlowV2Driver.button(['Add to prompt'],FlowV2Driver.composer());
 trigger.onclick=()=>{trigger.setAttribute('aria-expanded','true');const overlay=document.createElement('div');overlay.className='cdk-overlay-pane';overlay.innerHTML='<button><span class="upload-text">Tải nội dung nghe nhìn lên</span></button><input aria-label="Tìm kiếm thành phần" placeholder="Tìm kiếm thành phần"><p>Không tìm thấy thành phần nào.</p>';document.body.append(overlay);};
 await FlowV2Driver.openPicker('reference');expect(document.querySelector('[role=listbox]')).toBeNull();expect(FlowV2Driver.assetSearch()).toBeTruthy();
 const click=vi.spyOn(trigger,'click');await FlowV2Driver.openPicker('reference');expect(click).not.toHaveBeenCalled();
});
it('accepts immediate attachment on option selection without an Add confirmation',async()=>{
 const upload=async()=>{const overlay=document.querySelector('.picker')!;const option=document.createElement('button');option.setAttribute('role','option');option.textContent=file.name;option.onclick=()=>{const chip=document.createElement('flow-image-ingredient-chip');const img=document.createElement('img');Object.defineProperty(img,'complete',{value:true});Object.defineProperty(img,'naturalWidth',{value:1206});chip.append(img);document.querySelector('flow-ingredient-bar')!.append(chip);overlay.remove();};overlay.querySelector('[role=listbox]')!.append(option);};
 const result=await FlowV2Driver.attach(file,'reference',upload);expect(result.slot).toBe('reference');expect(FlowV2Driver.images()).toHaveLength(1);
});
it('selects only the exact ready image, excluding loading, video and partial names',async()=>{
 let selected='';const upload=async()=>{const list=document.querySelector('[role=listbox]')!;for(const [label,busy] of [[file.name+' Video',false],[file.name+' extra Image',false],[file.name,true],[file.name+' Hình ảnh',false]] as const){const b=document.createElement('button');b.setAttribute('role','option');b.textContent=label;if(busy)b.innerHTML+='<span role="progressbar"></span>';b.onclick=()=>{selected=label};list.append(b);}};
 await FlowV2Driver.attach(file,'reference',upload);expect(selected).toBe(file.name+' Hình ảnh');
});
it('fails explicitly if the UI attaches a video instead of an image',async()=>{
 const upload=async()=>{const b=document.createElement('button');b.setAttribute('role','option');b.textContent=file.name;b.onclick=()=>{document.querySelector('flow-ingredient-bar')!.append(document.createElement('flow-video-ingredient-chip'));document.querySelector('.picker')!.remove();};document.querySelector('[role=listbox]')!.append(b);};
 await expect(FlowV2Driver.attach(file,'reference',upload)).rejects.toThrow('FLOW_WRONG_REFERENCE_TYPE');
});
it('preserves an existing video draft instead of treating it as empty',async()=>{
 document.querySelector('flow-ingredient-bar')!.append(document.createElement('flow-video-ingredient-chip'));
 await expect(FlowV2Driver.prepare({mediaType:'Image'},attachFlowFileInPage)).rejects.toThrow('FLOW_DRAFT_NOT_EMPTY');
});
it('reads exact asset-title and image subtype from the observed real Flow markup',async()=>{
 let clicked=false;const upload=async()=>{const e=document.createElement('button');e.setAttribute('role','option');e.innerHTML='<div class="asset-thumbnail"><mat-icon>image</mat-icon></div><div class="asset-text"><span class="asset-title">'+file.name+'</span><span class="type-subtitle">Hình ảnh</span></div>';e.onclick=()=>{clicked=true};document.querySelector('[role=listbox]')!.append(e);};
 await FlowV2Driver.attach(file,'reference',upload);expect(clicked).toBe(true);
});

it('resolves exact Flow library tile name across =s512-rw thumbnail suffixes and multiple project images without calling fetch/upload',async()=>{
 const grid=document.createElement('div');
 grid.innerHTML=`
  <flow-grid-tile-container aria-label="First Nail Design"><flow-image-tile><img src="https://flow.google.com/asb/nail-111=s1024"></flow-image-tile></flow-grid-tile-container>
  <flow-grid-tile-container aria-label="Finished Nail Target"><flow-image-tile><img src="https://flow.google.com/asb/nail-222=s1024-rw"></flow-image-tile></flow-grid-tile-container>
  <flow-grid-tile-container aria-label="Third Nail Design"><flow-image-tile><img src="https://flow.google.com/asb/nail-333"></flow-image-tile></flow-grid-tile-container>
 `;
 document.body.append(grid);
 const targetImg=grid.querySelectorAll('img')[1];
 Object.defineProperty(targetImg,'currentSrc',{value:'https://flow.google.com/asb/nail-222=s1024-rw?authuser=0'});

 // Must resolve ONLY tile 2's name even when queried with =s512-rw suffix
 expect(FlowV2Driver.findFlowLibraryName('https://flow.google.com/asb/nail-222=s512-rw')).toBe('Finished Nail Target');

 // Mock picker showing all 3 options when opened
 const trigger=FlowV2Driver.button(['Add to prompt'],FlowV2Driver.composer());
 trigger.onclick=()=>{
  trigger.setAttribute('aria-expanded','true');
  const overlay=document.createElement('section');overlay.className='picker';
  overlay.innerHTML='<input aria-label="Search assets"><div role="listbox"></div>';
  for(const title of ['First Nail Design','Finished Nail Target','Third Nail Design']){
   const opt=document.createElement('button');opt.setAttribute('role','option');
   opt.innerHTML=`<div class="asset-text"><span class="asset-title">${title}</span><span class="type-subtitle">Hình ảnh</span></div>`;
   opt.onclick=()=>{
    const chip=document.createElement('flow-image-ingredient-chip');const img=document.createElement('img');
    img.src='https://flow.google.com/asb/nail-222';
    Object.defineProperty(img,'complete',{value:true});Object.defineProperty(img,'naturalWidth',{value:512});
    chip.append(img);document.querySelector('flow-ingredient-bar')!.append(chip);overlay.remove();
   };
   overlay.querySelector('[role=listbox]')!.append(opt);
  }
  document.body.append(overlay);
 };

 const uploadSpy=vi.fn();
 const fetchSpy=vi.fn();
 vi.stubGlobal('fetch',fetchSpy);
 try{
  const attached=await FlowV2Driver.attach({id:'ref-2',name:'',url:'https://flow.google.com/asb/nail-222=s512-rw',mimeType:'image/png'},'reference',uploadSpy);
  expect(attached.name).toBe('Finished Nail Target');
  expect(uploadSpy).not.toHaveBeenCalled();
  expect(fetchSpy).not.toHaveBeenCalled();
 }finally{
  vi.unstubAllGlobals();
 }
});

it('reuploads a readable /asb/ image when the asset is absent from the current project library',async()=>{
 const name='ai-studio-missing-test.png';
 const uploadSpy=vi.fn(async(image:FlowWireImage)=>{
  expect(image.url).toContain('/asb/nonexistent-999');
  const option=document.createElement('button');option.setAttribute('role','option');
  option.innerHTML=`<span class="asset-title">${name}</span><span class="type-subtitle">Hình ảnh</span>`;
  option.onclick=()=>{const chip=document.createElement('flow-image-ingredient-chip');const img=document.createElement('img');Object.defineProperty(img,'complete',{value:true});Object.defineProperty(img,'naturalWidth',{value:512});chip.append(img);document.querySelector('flow-ingredient-bar')!.append(chip);document.querySelector('.picker')?.remove();};
  document.querySelector('[role=listbox]')!.append(option);
  return {name};
 });
 const result=await FlowV2Driver.attach({id:'missing',name:'',url:'https://flow.google.com/asb/nonexistent-999=s512-rw',mimeType:'image/png'},'reference',uploadSpy);
 expect(result.name).toBe(name);
 expect(uploadSpy).toHaveBeenCalledTimes(1);
});

it('blocks submission when assertReferencesReady finds missing or unloaded reference chip in composer',()=>{
 expect(()=>FlowV2Driver.assertReferencesReady({refMedia:[{id:'r1'}]})).toThrow('FLOW_REFERENCE_NOT_ATTACHED');
 const chip=document.createElement('flow-image-ingredient-chip');
 const img=document.createElement('img');
 Object.defineProperty(img,'complete',{value:true});
 Object.defineProperty(img,'naturalWidth',{value:512});
 chip.append(img);
 document.querySelector('flow-ingredient-bar')!.append(chip);
 expect(()=>FlowV2Driver.assertReferencesReady({refMedia:[{id:'r1'}]})).not.toThrow();
});

it('disambiguates near-identical gallery URLs and asset titles (nail-1 vs nail-10)',()=>{
 const grid=document.createElement('div');
 grid.innerHTML=`
  <flow-grid-tile-container aria-label="Nail Asset 10"><flow-image-tile><img src="https://flow.google.com/asb/nail-10=s512-rw"></flow-image-tile></flow-grid-tile-container>
  <flow-grid-tile-container aria-label="Nail Asset 1"><flow-image-tile><img src="https://flow.google.com/asb/nail-1=s1024"></flow-image-tile></flow-grid-tile-container>
 `;
 document.body.append(grid);
 expect(FlowV2Driver.findFlowLibraryName('https://flow.google.com/asb/nail-1=s512-rw')).toBe('Nail Asset 1');
 expect(FlowV2Driver.findFlowLibraryName('https://flow.google.com/asb/nail-10')).toBe('Nail Asset 10');
});
