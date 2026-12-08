// @vitest-environment happy-dom
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {FlowV2Driver} from '../src/providers/flow/flowV2Driver';
import {attachFlowFileInPage, type FlowWireImage} from '../src/providers/flow/mediaTransport';
const file:FlowWireImage={id:'first',name:'ai-studio-start.png',mimeType:'image/png',base64:btoa('png-test-bytes')};
let received:File[]=[];
function addImageFilter(overlay:HTMLElement){
 const group=document.createElement('div');group.setAttribute('role','tablist');
 const all=document.createElement('button');all.setAttribute('role','tab');all.setAttribute('aria-selected','true');all.innerHTML='<mat-icon aria-hidden="true">dashboard</mat-icon><span class="mdc-list-item__primary-text">Tất cả</span>';
 const image=document.createElement('button');image.setAttribute('role','tab');image.setAttribute('aria-selected','false');image.innerHTML='<mat-icon aria-hidden="true">image</mat-icon><span class="mdc-list-item__primary-text">Hình ảnh</span>';
 image.onclick=()=>{all.setAttribute('aria-selected','false');image.setAttribute('aria-selected','true');};
 group.append(all,image);overlay.prepend(group);
 return image;
}
function picker(slot:string){
 const overlay=document.createElement('section');overlay.className='picker';overlay.innerHTML='<input aria-label="Search assets"><div role="listbox"></div><button>Upload media</button><button>Add to prompt</button>';addImageFilter(overlay);
 document.body.append(overlay);
 [...overlay.querySelectorAll('button')].find(b=>b.textContent==='Upload media')!.onclick=()=>{
  const input=document.createElement('input');input.type='file';
  input.onchange=()=>{received.push(input.files![0]);const b=document.createElement('button');b.setAttribute('role','option');b.textContent=input.files![0].name;overlay.querySelector('[role=listbox]')!.append(b);};input.click();
 };
 [...overlay.querySelectorAll('button')].find(b=>b.textContent==='Add to prompt')!.onclick=()=>{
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
it('uploads through the current Flow sidebar button whose icon text precedes its label',async()=>{
 document.body.innerHTML='<button><mat-icon>upload</mat-icon><span class="sidebar-footer-btn-text">Tải nội dung nghe nhìn lên</span></button>';
 const button=document.querySelector('button')!;
 button.onclick=()=>{const input=document.createElement('input');input.type='file';
  input.onchange=()=>received.push(input.files![0]);input.click();};
 const receipt=await attachFlowFileInPage(file);
 expect(receipt.name).toBe(file.name);
 expect(received.map(item=>item.name)).toEqual([file.name]);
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
it('blocks a matching old draft whose reference identity is unknown',async()=>{
 const prompt='Create a macro nail image';
 document.querySelector('[contenteditable=true]')!.textContent=prompt;
 const chip=document.createElement('flow-image-ingredient-chip');
 const image=document.createElement('img');
 Object.defineProperty(image,'complete',{value:true});
 Object.defineProperty(image,'naturalWidth',{value:320});
 chip.append(image);document.querySelector('flow-ingredient-bar')!.append(chip);
 await expect(FlowV2Driver.prepare({mediaType:'Image',model:'current-image',ratio:'9:16',prompt,refMedia:[file]},attachFlowFileInPage)).rejects.toThrow('FLOW_DRAFT_NOT_EMPTY');
 expect(FlowV2Driver.images()).toHaveLength(1);
 expect(received).toHaveLength(0);
 await expect(FlowV2Driver.prepare({mediaType:'Image',prompt:'A different task',refMedia:[file]},attachFlowFileInPage)).rejects.toThrow('FLOW_DRAFT_NOT_EMPTY');
});
it('blocks Generate if the current-run reference chip is replaced after upload',async()=>{
 const request={mediaType:'Image',model:'current-image',ratio:'9:16',refMedia:[file]};
 const attached=await FlowV2Driver.prepare(request,attachFlowFileInPage);
 FlowV2Driver.assertAttachedReceipts(request,attached);
 FlowV2Driver.images()[0].src='https://flow.google.com/asb/a-different-image';
 expect(()=>FlowV2Driver.assertAttachedReceipts(request,attached)).toThrow('FLOW_INPUT_IDENTITY_UNVERIFIED');
});
it('refuses a library option when Flow attaches a different image thumbnail',async()=>{
 const upload=async()=>{const option=document.createElement('button');option.setAttribute('role','option');option.innerHTML=`<img src="https://flow.google.com/asb/expected=s512-rw"><span class="asset-title">${file.name}</span>`;
  option.onclick=()=>{const chip=document.createElement('flow-image-ingredient-chip');const img=document.createElement('img');img.src='https://flow.google.com/asb/wrong-image';Object.defineProperty(img,'complete',{value:true});Object.defineProperty(img,'naturalWidth',{value:512});chip.append(img);document.querySelector('flow-ingredient-bar')!.append(chip);document.querySelector('.picker')?.remove();};
  document.querySelector('[role=listbox]')!.append(option);return {name:file.name};};
 await expect(FlowV2Driver.attach(file,'reference',upload)).rejects.toThrow('FLOW_INPUT_IDENTITY_UNVERIFIED');
});
it('selects a reused library image only after its pixels match the uploaded file',async()=>{
 const reused='ai-studio-first-old-reference.png';
 const decoy='ai-studio-first-other-reference.png';
 vi.spyOn(FlowV2Driver,'waitAtInterval').mockRejectedValueOnce(Error('FLOW_UPLOAD_ACCEPTED_ASSET_NOT_INDEXED'));
 vi.spyOn(FlowV2Driver,'matchesUploadedImage').mockImplementation(async(_image,option)=>
   option.querySelector('.asset-title')?.textContent===reused);
 const upload=async()=>{
  const list=document.querySelector('[role=listbox]')!;
  for(const name of [decoy,reused]){
   const option=document.createElement('button');option.setAttribute('role','option');
   option.innerHTML=`<img src="https://flow.google.com/asb/${name}"><span class="asset-title">${name}</span>`;
   option.onclick=()=>{const chip=document.createElement('flow-image-ingredient-chip');const img=document.createElement('img');
    img.src=`https://flow.google.com/asb/${name}`;Object.defineProperty(img,'complete',{value:true});
    Object.defineProperty(img,'naturalWidth',{value:512});chip.append(img);
    document.querySelector('flow-ingredient-bar')!.append(chip);document.querySelector('.picker')?.remove();};
   list.append(option);
  }
  return {name:file.name};
 };
 const result=await FlowV2Driver.attach(file,'reference',upload);
 expect(result.name).toBe(reused);
 expect(FlowV2Driver.matchesUploadedImage).toHaveBeenCalledTimes(2);
});
it('unknown named model falls back to current Flow model and still uploads its image',async()=>{
 const attached=await FlowV2Driver.prepare({mediaType:'Image',model:'unverified-model',refMedia:[file]},attachFlowFileInPage);
 expect(attached).toHaveLength(1);expect(received).toHaveLength(1);
 expect(FlowV2Driver.lastConfigurationWarnings.join(' ')).toContain('FLOW_MODEL_UNAVAILABLE');
});
it('opens the observed Vietnamese empty CDK asset picker without any listbox',async()=>{
 const trigger=FlowV2Driver.button(['Add to prompt'],FlowV2Driver.composer());
 trigger.onclick=()=>{trigger.setAttribute('aria-expanded','true');const overlay=document.createElement('div');overlay.className='cdk-overlay-pane';overlay.innerHTML='<button><span class="upload-text">Tải nội dung nghe nhìn lên</span></button><input aria-label="Tìm kiếm thành phần" placeholder="Tìm kiếm thành phần"><p>Không tìm thấy thành phần nào.</p>';document.body.append(overlay);};
 await FlowV2Driver.openPicker('reference');expect(document.querySelector('[role=listbox]')).toBeNull();expect(FlowV2Driver.assetSearch()).toBeTruthy();
 const click=vi.spyOn(trigger,'click');await FlowV2Driver.openPicker('reference');expect(click).not.toHaveBeenCalled();
});
it('selects Flow image tab using its visible title while ignoring Material icon text',async()=>{
 const overlay=document.createElement('div');overlay.className='cdk-overlay-pane';overlay.innerHTML='<input aria-label="Tìm kiếm thành phần">';
 const imageTab=addImageFilter(overlay);document.body.append(overlay);
 expect(imageTab.textContent?.trim()).toBe('imageHình ảnh');
 expect(imageTab.getAttribute('aria-selected')).toBe('false');
 await FlowV2Driver.selectImageAssetFilter();
 expect(imageTab.getAttribute('aria-selected')).toBe('true');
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

it('uploads a public image URL before searching its generated filename',async()=>{
 const remote:FlowWireImage={id:'workflow-ref-0',name:'ai-studio-workflow-ref-0-reference.jpg',url:'https://dragonnail.com/cdn/shop/files/reference.jpg',mimeType:'image/jpeg'};
 const upload=vi.fn(async(image:FlowWireImage)=>{
  expect(image.url).toBe(remote.url);
  expect((document.querySelector('input[aria-label="Search assets"]') as HTMLInputElement).value).toBe('');
  const option=document.createElement('button');option.type='button';option.setAttribute('role','option');option.className='asset-item';
  option.innerHTML=`<flow-add-menu-asset-item><div class="asset-thumbnail"><img class="asset-thumbnail-image"></div><div class="asset-text"><span class="asset-title">${remote.name}</span></div></flow-add-menu-asset-item>`;
  option.onclick=()=>{const chip=document.createElement('flow-image-ingredient-chip');const img=document.createElement('img');Object.defineProperty(img,'complete',{value:true});Object.defineProperty(img,'naturalWidth',{value:512});chip.append(img);document.querySelector('flow-ingredient-bar')!.append(chip);document.querySelector('.picker')?.remove();};
  document.querySelector('[role=listbox]')!.append(option);
  return {name:remote.name};
 });
 const result=await FlowV2Driver.attach(remote,'reference',upload);
 expect(upload).toHaveBeenCalledOnce();
 expect(result.name).toBe(remote.name);
 expect(FlowV2Driver.images()).toHaveLength(1);
});

it('keeps polling the newly uploaded image when Chrome returns no upload receipt',async()=>{
 const remote:FlowWireImage={id:'workflow-ref-0',name:'ai-studio-workflow-ref-0-reference.jpg',url:'https://dragonnail.com/cdn/shop/files/reference.jpg',mimeType:'image/jpeg'};
 const waitForIndexedUpload=vi.spyOn(FlowV2Driver,'waitAtInterval');
 let queryAtSelection='';
 const upload=vi.fn(async()=>{
  expect((document.querySelector('input[aria-label="Search assets"]') as HTMLInputElement).value).toBe('');
  const option=document.createElement('button');option.type='button';option.setAttribute('role','option');
  option.innerHTML=`<span class="asset-title">${remote.name}</span><span class="type-subtitle">Hình ảnh</span>`;
  option.onclick=()=>{queryAtSelection=(document.querySelector('input[aria-label="Search assets"]') as HTMLInputElement).value;const chip=document.createElement('flow-image-ingredient-chip');const img=document.createElement('img');Object.defineProperty(img,'complete',{value:true});Object.defineProperty(img,'naturalWidth',{value:512});chip.append(img);document.querySelector('flow-ingredient-bar')!.append(chip);document.querySelector('.picker')?.remove();};
  document.querySelector('[role=listbox]')!.append(option);
  return null;
 });
 const result=await FlowV2Driver.attach(remote,'reference',upload);
 expect(upload).toHaveBeenCalledOnce();
 expect(waitForIndexedUpload).toHaveBeenCalledOnce();
 expect(queryAtSelection).toBe(remote.name);
 expect(result.name).toBe(remote.name);
 expect(FlowV2Driver.images()).toHaveLength(1);
});

it('never searches for a generated filename when the image URL and bytes were lost',async()=>{
 const nameOnly:FlowWireImage={id:'workflow-ref-0',name:'ai-studio-workflow-ref-0-random-reference.jpg',mimeType:'image/jpeg'};
 const upload=vi.fn();
 await expect(FlowV2Driver.attach(nameOnly,'reference',upload)).rejects.toThrow('FLOW_REFERENCE_BYTES_MISSING');
 expect(upload).not.toHaveBeenCalled();
 expect(document.querySelector('.picker')).toBeNull();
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
  addImageFilter(overlay);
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
 const video=document.createElement('flow-grid-tile-container');
 video.setAttribute('aria-label','Earlier video with the same poster');
 video.innerHTML='<flow-video-tile><img src="https://flow.google.com/asb/nonexistent-999=s512-rw"></flow-video-tile>';
 document.body.append(video);
 expect(FlowV2Driver.findFlowLibraryName('https://flow.google.com/asb/nonexistent-999=s512-rw')).toBe('');
 const uploadSpy=vi.fn(async(image:FlowWireImage)=>{
  expect(image.url).toContain('/asb/nonexistent-999');
  expect(document.querySelector('[role="tab"][aria-selected="true"] .mdc-list-item__primary-text')?.textContent).toBe('Hình ảnh');
  expect((document.querySelector('input[aria-label="Search assets"]') as HTMLInputElement).value).toBe('');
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
