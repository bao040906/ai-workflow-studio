// @vitest-environment happy-dom
import {beforeEach,afterEach,it,expect,vi} from 'vitest';
import {FlowV2Driver} from '../src/providers/flow/flowV2Driver';
import {attachFlowFileInPage, type FlowWireImage} from '../src/providers/flow/mediaTransport';
const file:FlowWireImage={id:'first',name:'ai-studio-start.png',mimeType:'image/png',base64:btoa('png-test-bytes')};
let received:File[]=[];
let selectedName='';
function picker(slot:string){
 const overlay=document.createElement('section');overlay.className='picker';overlay.innerHTML='<input aria-label="Search assets"><div role="listbox"></div><button>Upload media</button><button>Add to prompt</button>';
 document.body.append(overlay);
 overlay.querySelector('button')!.getBoundingClientRect=()=>({x:0,y:0,width:100,height:30,top:0,right:100,bottom:30,left:0,toJSON:()=>({})});
 overlay.querySelectorAll('button')[0].onclick=()=>{
  const input=document.createElement('input');input.type='file';
  input.onchange=()=>{received.push(input.files![0]);const name=input.files![0].name;const tile=document.createElement('flow-grid-tile-container');tile.setAttribute('aria-label',name);tile.innerHTML=`<img data-media-id="test-${name}" src="https://flow.google.com/asb/test-${name}=s512-rw"><span class="asset-title">${name}</span>`;document.body.append(tile);const b=document.createElement('button');b.setAttribute('role','option');b.innerHTML=`<span class="asset-title">${name}</span><span class="type-subtitle">Image</span>`;b.onclick=()=>{selectedName=name};overlay.querySelector('[role=listbox]')!.append(b);};input.click();
 };
 overlay.querySelectorAll('button')[1].onclick=()=>{
  const chip=document.createElement('flow-image-ingredient-chip');const img=document.createElement('img');img.src='https://flow.google.com/asb/test-'+selectedName+'=s512-rw';
  Object.defineProperty(img,'complete',{value:true});Object.defineProperty(img,'naturalWidth',{value:320});chip.append(img);
  const container=slot==='reference'?document.querySelector('flow-ingredient-bar')!:document.querySelectorAll('.frame-trigger')[slot==='first'?0:1];container.append(chip);container.querySelector('.empty-chip')?.remove();overlay.remove();
 };
}
beforeEach(()=>{
 const originalWait=FlowV2Driver.wait.bind(FlowV2Driver);vi.spyOn(FlowV2Driver,'wait').mockImplementation((read,description)=>originalWait(read,description,1000));
 received=[];selectedName='';window.location.href='https://flow.google.com/project/test-project';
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
 const request={frames:{firstFrame:file,lastFrame:{...file,id:'last',name:'ai-studio-end.png'}}};
 await FlowV2Driver.prepare({mediaType:'Video',model:'current-video',ratio:'16:9',duration:'default',...request},attachFlowFileInPage);
 FlowV2Driver.assertFramesReady(request);
 document.querySelectorAll('.frame-trigger')[0].querySelector('img')!.remove();
 expect(()=>FlowV2Driver.assertFramesReady(request)).toThrow('FLOW_FRAME_NOT_READY: firstFrame');
 const chip=document.querySelectorAll('.frame-trigger')[1];const alert=document.createElement('span');alert.setAttribute('role','alert');chip.append(alert);
 expect(()=>FlowV2Driver.assertFramesReady({frames:{lastFrame:file}})).toThrow('FLOW_FRAME_NOT_READY: lastFrame');
});
it('blocks a loaded but wrong first/last frame instead of trusting thumbnail readiness',()=>{
 const frame=document.createElement('img');
 frame.src='https://flow.google.com/asb/other-finger=s512-rw';
 Object.defineProperty(frame,'complete',{value:true});
 Object.defineProperty(frame,'naturalWidth',{value:512});
 document.querySelectorAll('.frame-trigger')[0].append(frame);
 document.querySelectorAll('.frame-trigger')[0].querySelector('.empty-chip')?.remove();
 const expected:FlowWireImage={id:'expected-frame',name:'',mimeType:'image/png',url:'https://flow.google.com/asb/expected-finger=s1024-rw'};
 expect(()=>FlowV2Driver.assertFramesReady({frames:{firstFrame:expected}})).toThrow('FLOW_FRAME_MISMATCH:');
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
 const tile=document.createElement('flow-grid-tile-container');tile.setAttribute('aria-label',file.name);tile.innerHTML='<img data-media-id="resume-ref" src="https://flow.google.com/asb/resume-ref=s512-rw"><span class="asset-title">'+file.name+'</span>';document.body.append(tile);
 const chip=document.createElement('flow-image-ingredient-chip');
 const image=document.createElement('img');
 image.src='https://flow.google.com/asb/resume-ref=s512-rw';
 Object.defineProperty(image,'complete',{value:true});
 Object.defineProperty(image,'naturalWidth',{value:320});
 chip.append(image);document.querySelector('flow-ingredient-bar')!.append(chip);
 const attached=await FlowV2Driver.prepare({mediaType:'Image',model:'current-image',ratio:'9:16',prompt,refMedia:[file]},attachFlowFileInPage);
 expect(attached).toHaveLength(0);
 expect(FlowV2Driver.images()).toHaveLength(1);
 expect(received).toHaveLength(0);
 await expect(FlowV2Driver.prepare({mediaType:'Image',prompt:'A different task',refMedia:[file]},attachFlowFileInPage)).rejects.toThrow('FLOW_DRAFT_NOT_EMPTY');
});
it('replaces a stale reference chip for the same queued prompt before attaching the requested image',async()=>{
 const prompt='Create a macro nail image';
 document.querySelector('[contenteditable=true]')!.textContent=prompt;
 const stale=document.createElement('flow-image-ingredient-chip');const oldImage=document.createElement('img');oldImage.src='https://flow.google.com/asb/old-product=s512-rw';
 Object.defineProperty(oldImage,'complete',{value:true});Object.defineProperty(oldImage,'naturalWidth',{value:512});stale.append(oldImage);
 const remove=document.createElement('button');remove.setAttribute('aria-label','Remove image');remove.onclick=()=>stale.remove();stale.append(remove);
 document.querySelector('flow-ingredient-bar')!.append(stale);
 const attached=await FlowV2Driver.prepare({mediaType:'Image',model:'current-image',ratio:'9:16',prompt,refMedia:[file]},attachFlowFileInPage);
 expect(attached).toHaveLength(1);
 expect(stale.isConnected).toBe(false);
 expect(FlowV2Driver.images()).toHaveLength(1);
 expect(()=>FlowV2Driver.assertReferencesReady({refMedia:[file]})).not.toThrow();
 expect(received).toHaveLength(1);
});
it('unsupported named model fails before uploading',async()=>{
 await expect(FlowV2Driver.prepare({mediaType:'Image',model:'unverified-model',refMedia:[file]},attachFlowFileInPage)).rejects.toThrow('CAPABILITY_UNAVAILABLE');expect(received).toHaveLength(0);
});
it('reads Flow duration when the visible label is nested, but rejects a different selected duration',()=>{
 const label=document.createElement('div');
 label.innerHTML='<span><span>Độ dài</span> <span>10</span> <span>giây</span></span>';
 document.body.append(label);
 expect(FlowV2Driver.hasDurationReadback(10)).toBe(true);
 expect(FlowV2Driver.hasDurationReadback(8)).toBe(false);
 expect(FlowV2Driver.hasDurationReadback(Number.NaN)).toBe(false);
});
it('opens the observed Vietnamese empty CDK asset picker without any listbox',async()=>{
 const trigger=FlowV2Driver.button(['Add to prompt'],FlowV2Driver.composer());
 trigger.onclick=()=>{trigger.setAttribute('aria-expanded','true');const overlay=document.createElement('div');overlay.className='cdk-overlay-pane';overlay.innerHTML='<button><span class="upload-text">Tải nội dung nghe nhìn lên</span></button><input aria-label="Tìm kiếm thành phần" placeholder="Tìm kiếm thành phần"><p>Không tìm thấy thành phần nào.</p>';document.body.append(overlay);};
 await FlowV2Driver.openPicker('reference');expect(document.querySelector('[role=listbox]')).toBeNull();expect(FlowV2Driver.assetSearch()).toBeTruthy();
 const click=vi.spyOn(trigger,'click');await FlowV2Driver.openPicker('reference');expect(click).not.toHaveBeenCalled();
});
it('accepts immediate attachment on option selection without an Add confirmation',async()=>{
 const upload=async()=>{const tile=document.createElement('flow-grid-tile-container');tile.setAttribute('aria-label',file.name);tile.innerHTML=`<img data-media-id="immediate-image" src="https://flow.google.com/asb/immediate-image=s512-rw"><span class="asset-title">${file.name}</span>`;document.body.append(tile);const overlay=document.querySelector('.picker')!;const option=document.createElement('button');option.setAttribute('role','option');option.textContent=file.name;option.onclick=()=>{selectedName=file.name;const chip=document.createElement('flow-image-ingredient-chip');const img=document.createElement('img');img.src='https://flow.google.com/asb/immediate-image=s512-rw';Object.defineProperty(img,'complete',{value:true});Object.defineProperty(img,'naturalWidth',{value:1206});chip.append(img);document.querySelector('flow-ingredient-bar')!.append(chip);overlay.remove();};overlay.querySelector('[role=listbox]')!.append(option);};
 const result=await FlowV2Driver.attach(file,'reference',upload);expect(result.slot).toBe('reference');expect(FlowV2Driver.images()).toHaveLength(1);
});
it('waits for Flow to index an uploaded image before searching the picker',async()=>{
 const name='ai-studio-first-unique-reference.webp';
 let indexed=false, searchedBeforeIndexed=false;
 const upload=async()=>{
  const input=FlowV2Driver.assetSearch()!;
  input.addEventListener('input',()=>{
   if(input.value!==name)return;
   if(!indexed)searchedBeforeIndexed=true;
   const option=document.createElement('button');option.setAttribute('role','option');option.innerHTML=`<span class="asset-title">${name}</span><span class="type-subtitle">Hình ảnh</span>`;
   option.onclick=()=>{const chip=document.createElement('flow-image-ingredient-chip');const img=document.createElement('img');img.src='https://flow.google.com/asb/committed-id=s512-rw';Object.defineProperty(img,'complete',{value:true});Object.defineProperty(img,'naturalWidth',{value:1206});chip.append(img);document.querySelector('flow-ingredient-bar')!.append(chip);document.querySelector('.picker')!.remove();};
   document.querySelector('[role=listbox]')!.append(option);
  });
  setTimeout(()=>{
   // Flow first paints an optimistic filename card while the upload is still
   // processing. It is not a committed library item and must not trigger search.
   const tile=document.createElement('flow-grid-tile-container');tile.setAttribute('aria-label',name);tile.innerHTML=`<span class="asset-title">${name}</span>`;document.body.append(tile);
   setTimeout(()=>{tile.innerHTML=`<img data-media-id="committed-id" src="https://flow.google.com/asb/committed-id=s512-rw"><span class="asset-title">${name}</span>`;indexed=true;},150);
  },100);
  return {name};
 };
 await FlowV2Driver.attach({...file,name},'reference',upload);
 expect(indexed).toBe(true);
 expect(searchedBeforeIndexed).toBe(false);
 expect(FlowV2Driver.images()).toHaveLength(1);
});
it('does not re-upload a committed image when picker search has not indexed it yet',async()=>{
 const name='ai-studio-committed-but-not-searchable.webp';
 let uploads=0;
 const upload=async()=>{
  uploads++;
  const tile=document.createElement('flow-grid-tile-container');tile.setAttribute('aria-label',name);
  tile.innerHTML=`<img data-media-id="committed-id" src="https://flow.google.com/asb/committed-id=s512-rw"><span class="asset-title">${name}</span>`;
  document.body.append(tile);
  return {name};
 };
 await expect(FlowV2Driver.attachInputs({refMedia:[{...file,name}]},upload)).rejects.toThrow('FLOW_UPLOAD_PICKER_NOT_READY');
 expect(uploads).toBe(1);
});
it('does not retry an upload while Flow has not indexed its image',async()=>{
 let uploads=0;
 await expect(FlowV2Driver.attachInputs({refMedia:[file]},async()=>{uploads++;return {name:file.name};}))
  .rejects.toThrow('FLOW_UPLOAD_NOT_INDEXED');
 expect(uploads).toBe(1);
});
it('selects only the exact ready image, excluding loading, video and partial names',async()=>{
 let selected='';const tile=document.createElement('flow-grid-tile-container');tile.setAttribute('aria-label',file.name);tile.innerHTML=`<img data-media-id="test-${file.name}" src="https://flow.google.com/asb/test-${file.name}=s512-rw"><span class="asset-title">${file.name}</span>`;document.body.append(tile);const upload=async()=>{const list=document.querySelector('[role=listbox]')!;for(const [label,busy] of [[file.name+' Video',false],[file.name+' extra Image',false],[file.name,true],[file.name+' Hình ảnh',false]] as const){const b=document.createElement('button');b.setAttribute('role','option');b.textContent=label;if(busy)b.innerHTML+='<span role="progressbar"></span>';b.onclick=()=>{selected=label;selectedName=file.name};list.append(b);}};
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
 let clicked=false;const tile=document.createElement('flow-grid-tile-container');tile.setAttribute('aria-label',file.name);tile.innerHTML=`<img data-media-id="test-${file.name}" src="https://flow.google.com/asb/test-${file.name}=s512-rw"><span class="asset-title">${file.name}</span>`;document.body.append(tile);const upload=async()=>{const e=document.createElement('button');e.setAttribute('role','option');e.innerHTML='<div class="asset-thumbnail"><mat-icon>image</mat-icon></div><div class="asset-text"><span class="asset-title">'+file.name+'</span><span class="type-subtitle">Hình ảnh</span></div>';e.onclick=()=>{clicked=true;selectedName=file.name};document.querySelector('[role=listbox]')!.append(e);};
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

it('selects the requested ASB image when Flow has multiple assets with the same title',async()=>{
 const title='Photographing nail design on finger';
 const otherUrl='https://flow.google.com/asb/duplicate-title-other=s512-rw';
 const targetUrl='https://flow.google.com/asb/duplicate-title-target=s1024-rw';
 for(const url of [otherUrl,targetUrl]){
  const tile=document.createElement('flow-grid-tile-container');
  tile.setAttribute('aria-label',title);
  tile.innerHTML=`<flow-image-tile><img src="${url}"></flow-image-tile><span class="asset-title">${title}</span>`;
  document.body.append(tile);
 }

 let selectedUrl='';
 const trigger=FlowV2Driver.button(['Add to prompt'],FlowV2Driver.composer());
 trigger.onclick=()=>{
  trigger.setAttribute('aria-expanded','true');
  const overlay=document.createElement('section');
  overlay.className='picker';
  overlay.innerHTML='<input aria-label="Search assets"><div role="listbox"></div>';
  for(const url of [otherUrl,targetUrl]){
   const option=document.createElement('button');
   option.setAttribute('role','option');
   option.innerHTML=`<img src="${url}"><span class="asset-title">${title}</span><span class="type-subtitle">Hình ảnh</span>`;
   option.onclick=()=>{
    selectedUrl=url;
    const chip=document.createElement('flow-image-ingredient-chip');
    const img=document.createElement('img');
    img.src=url;
    Object.defineProperty(img,'complete',{value:true});
    Object.defineProperty(img,'naturalWidth',{value:512});
    chip.append(img);
    document.querySelector('flow-ingredient-bar')!.append(chip);
    overlay.remove();
   };
   overlay.querySelector('[role=listbox]')!.append(option);
  }
  document.body.append(overlay);
 };

 await FlowV2Driver.attach({
  id:'duplicate-title-target',name:title,url:targetUrl,mimeType:'image/png'
 },'reference',vi.fn());
 expect(selectedUrl).toBe(targetUrl);
 expect(FlowV2Driver.images()[0].src).toBe(targetUrl);
});

it('rejects a different attached asset even when its title is unique',async()=>{
 const title='Photographing nail design on finger';
 const requestedUrl='https://flow.google.com/asb/requested-output=s1024-rw';
 const attachedUrl='https://flow.google.com/asb/flow-ingredient-alias=s512-rw';
 const tile=document.createElement('flow-grid-tile-container');
 tile.setAttribute('aria-label',title);
 tile.innerHTML=`<flow-image-tile><img src="${requestedUrl}"></flow-image-tile><span class="asset-title">${title}</span>`;
 document.body.append(tile);

 const trigger=FlowV2Driver.button(['Add to prompt'],FlowV2Driver.composer());
 trigger.onclick=()=>{
  trigger.setAttribute('aria-expanded','true');
  const overlay=document.createElement('section');
  overlay.className='picker';
  overlay.innerHTML='<input aria-label="Search assets"><div role="listbox"></div>';
  const option=document.createElement('button');
  option.setAttribute('role','option');
  option.innerHTML=`<span class="asset-title">${title}</span><span class="type-subtitle">Hình ảnh</span>`;
  option.onclick=()=>{
   const chip=document.createElement('flow-image-ingredient-chip');
   const img=document.createElement('img');
   img.src=attachedUrl;
   Object.defineProperty(img,'complete',{value:true});
   Object.defineProperty(img,'naturalWidth',{value:512});
   chip.append(img);
   document.querySelector('flow-ingredient-bar')!.append(chip);
   overlay.remove();
  };
  overlay.querySelector('[role=listbox]')!.append(option);
  document.body.append(overlay);
 };

 const request:FlowWireImage={id:'rewritten-reference',name:'',url:requestedUrl,mimeType:'image/png'};
 await expect(FlowV2Driver.attach(request,'reference',vi.fn())).rejects.toThrow('FLOW_REFERENCE_MISMATCH');
});

it('reuploads a readable /asb/ image when the asset is absent from the current project library',async()=>{
 const name='ai-studio-missing-test.png';
 const uploadSpy=vi.fn(async(image:FlowWireImage)=>{
  expect(image.url).toContain('/asb/nonexistent-999');
  const tile=document.createElement('flow-grid-tile-container');tile.setAttribute('aria-label',name);
  tile.innerHTML=`<img data-media-id="reuploaded-id" src="https://flow.google.com/asb/reuploaded-id=s512-rw"><span class="asset-title">${name}</span>`;
  document.body.append(tile);
 const option=document.createElement('button');option.setAttribute('role','option');
  option.innerHTML=`<span class="asset-title">${name}</span><span class="type-subtitle">Hình ảnh</span>`;
  option.onclick=()=>{const chip=document.createElement('flow-image-ingredient-chip');const img=document.createElement('img');img.src='https://flow.google.com/asb/reuploaded-id=s512-rw';Object.defineProperty(img,'complete',{value:true});Object.defineProperty(img,'naturalWidth',{value:512});chip.append(img);document.querySelector('flow-ingredient-bar')!.append(chip);document.querySelector('.picker')?.remove();};
  document.querySelector('[role=listbox]')!.append(option);
  return {name};
 });
 const result=await FlowV2Driver.attach({id:'missing',name:'',url:'https://flow.google.com/asb/nonexistent-999=s512-rw',mimeType:'image/png'},'reference',uploadSpy);
 expect(result.name).toBe(name);
 expect(uploadSpy).toHaveBeenCalledTimes(1);
});

it('blocks submission when assertReferencesReady finds missing or unloaded reference chip in composer',()=>{
 const reference={id:'r1',name:'ref-r1.jpg',url:'https://flow.google.com/asb/ref-r1'};
 expect(()=>FlowV2Driver.assertReferencesReady({refMedia:[reference]})).toThrow('FLOW_REFERENCE_NOT_ATTACHED');
 const chip=document.createElement('flow-image-ingredient-chip');
 const img=document.createElement('img');
 img.src='https://flow.google.com/asb/ref-r1=s512-rw';
 Object.defineProperty(img,'complete',{value:true});
 Object.defineProperty(img,'naturalWidth',{value:512});
 chip.append(img);
 document.querySelector('flow-ingredient-bar')!.append(chip);
 expect(()=>FlowV2Driver.assertReferencesReady({refMedia:[reference]})).not.toThrow();
});

it('blocks a loaded but stale reference image instead of reusing it for another node',()=>{
 const wanted:FlowWireImage={id:'wanted',name:'wanted.jpg',mimeType:'image/jpeg',url:'https://flow.google.com/asb/wanted'};
 const tile=document.createElement('flow-grid-tile-container');tile.setAttribute('aria-label','old.jpg');tile.innerHTML='<img data-media-id="old-ref" src="https://flow.google.com/asb/old=s512-rw"><span class="asset-title">old.jpg</span>';document.body.append(tile);
 const chip=document.createElement('flow-image-ingredient-chip');const img=document.createElement('img');img.src='https://flow.google.com/asb/old=s512-rw';
 Object.defineProperty(img,'complete',{value:true});Object.defineProperty(img,'naturalWidth',{value:512});chip.append(img);document.querySelector('flow-ingredient-bar')!.append(chip);
 expect(()=>FlowV2Driver.assertReferencesReady({refMedia:[wanted]})).toThrow('FLOW_REFERENCE_MISMATCH');
});

it('removes Flow hover-dismiss chip and reattaches the exact requested image after its thumbnail changes',async()=>{
 const prompt='Create a macro nail image';
 document.querySelector('[contenteditable=true]')!.textContent=prompt;
 await FlowV2Driver.prepare({mediaType:'Image',model:'current-image',ratio:'9:16',prompt,refMedia:[file]},attachFlowFileInPage);
 const attached=FlowV2Driver.images()[0];
 expect(()=>FlowV2Driver.assertReferencesReady({refMedia:[file]})).not.toThrow();

  // Flow may reuse the same chip element when changing a draft or project.
  // Its dismiss button is a hover overlay, while chip-container opens preview.
 attached.src='https://flow.google.com/asb/old-blue-product=s512-rw';
  const staleChip=attached.closest<HTMLElement>('flow-image-ingredient-chip')!;
  const hoverDismiss=document.createElement('div');
  hoverDismiss.className='hover-icon-overlay';
  hoverDismiss.dataset.state='closed';
  const cancelIcon=document.createElement('mat-icon');
  cancelIcon.textContent='cancel';
  hoverDismiss.append(cancelIcon);
  hoverDismiss.addEventListener('click',()=>staleChip.remove());
  staleChip.append(hoverDismiss);

  await FlowV2Driver.prepare({mediaType:'Image',model:'current-image',ratio:'9:16',prompt,refMedia:[file]},attachFlowFileInPage);
  expect(staleChip.isConnected).toBe(false);
  expect(FlowV2Driver.images()).toHaveLength(1);
  expect(()=>FlowV2Driver.assertReferencesReady({refMedia:[file]})).not.toThrow();
});

it('keeps an exact Flow reference verified when the chip DOM is recreated with the same media URL',async()=>{
 const prompt='Create a macro nail image';
 document.querySelector('[contenteditable=true]')!.textContent=prompt;
 await FlowV2Driver.prepare({mediaType:'Image',model:'current-image',ratio:'9:16',prompt,refMedia:[file]},attachFlowFileInPage);
 const attached=FlowV2Driver.images()[0];
 const verifiedUrl=attached.currentSrc||attached.src;
 expect(()=>FlowV2Driver.assertReferencesReady({refMedia:[file]})).not.toThrow();

 // Flow can replace the chip subtree during prompt readback. Remove the
 // virtualized library tile too, so verification must use the prior exact URL
 // check instead of depending on a visible gallery card or the old img object.
 const oldChip=attached.closest('flow-image-ingredient-chip')!;
 const replacementChip=document.createElement('flow-image-ingredient-chip');
 const replacementImage=document.createElement('img');replacementImage.src=verifiedUrl;
 Object.defineProperty(replacementImage,'complete',{value:true});
 Object.defineProperty(replacementImage,'naturalWidth',{value:320});
 replacementChip.append(replacementImage);oldChip.replaceWith(replacementChip);
 document.querySelectorAll('flow-grid-tile-container').forEach(tile=>tile.remove());
 expect(()=>FlowV2Driver.assertReferencesReady({refMedia:[file]})).not.toThrow();
});

it('removes a loaded mismatched chip and retries attachment instead of accepting readiness alone',async()=>{
 const targetUrl='https://flow.google.com/asb/verified-target=s512-rw';
 const tile=document.createElement('flow-grid-tile-container');tile.setAttribute('aria-label',file.name);
 tile.innerHTML=`<img data-media-id="verified-target" src="${targetUrl}"><span class="asset-title">${file.name}</span>`;
 document.body.append(tile);
 const addChip=(url:string,removable=false)=>{
  const chip=document.createElement('flow-image-ingredient-chip');const img=document.createElement('img');img.src=url;
  Object.defineProperty(img,'complete',{value:true});Object.defineProperty(img,'naturalWidth',{value:512});chip.append(img);
  if(removable){const dismiss=document.createElement('div');dismiss.className='hover-icon-overlay';const icon=document.createElement('mat-icon');icon.textContent='cancel';dismiss.append(icon);dismiss.addEventListener('click',()=>chip.remove());chip.append(dismiss);}
  document.querySelector('flow-ingredient-bar')!.append(chip);return chip;
 };
 const attach=vi.spyOn(FlowV2Driver,'attach')
  .mockImplementationOnce(async()=>{addChip('https://flow.google.com/asb/stale-other-product=s512-rw',true);throw Error('FLOW_REFERENCE_MISMATCH');})
  .mockImplementationOnce(async()=>{addChip(targetUrl);return{name:file.name,slot:'reference',src:targetUrl};});

 const attached=await FlowV2Driver.attachInputs({refMedia:[file]},vi.fn());
 expect(attach).toHaveBeenCalledTimes(2);
 expect(attached).toHaveLength(1);
 expect(FlowV2Driver.images()).toHaveLength(1);
 expect(()=>FlowV2Driver.assertReferencesReady({refMedia:[file]})).not.toThrow();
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

it('replaces a retained first frame before attaching the requested frame',async()=>{
 const slot=document.querySelectorAll('.frame-trigger')[0];slot.querySelector('.empty-chip')?.remove();
 const old=document.createElement('flow-image-ingredient-chip');const image=document.createElement('img');image.src='https://flow.google.com/asb/stale';Object.defineProperty(image,'complete',{value:true});Object.defineProperty(image,'naturalWidth',{value:512});old.append(image);
 const dismiss=document.createElement('div');dismiss.className='hover-icon-overlay';dismiss.innerHTML='<mat-icon>cancel</mat-icon>';dismiss.onclick=()=>old.remove();old.append(dismiss);slot.append(old);
 const url='https://flow.google.com/asb/exact-frame';
 const attach=vi.spyOn(FlowV2Driver,'attach').mockImplementation(async()=>{const chip=document.createElement('flow-image-ingredient-chip');const img=document.createElement('img');img.src=url;Object.defineProperty(img,'complete',{value:true});Object.defineProperty(img,'naturalWidth',{value:512});chip.append(img);slot.append(chip);return{name:'frame',slot:'first',src:url};});
 await FlowV2Driver.attachInputs({frames:{firstFrame:{id:'first',name:'frame',url,mimeType:'image/png'}}},vi.fn());
 expect(old.isConnected).toBe(false);expect(attach).toHaveBeenCalledTimes(1);expect(slot.querySelector('img')?.src).toBe(url);
});
