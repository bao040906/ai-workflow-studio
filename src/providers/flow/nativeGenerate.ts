/** User-opted-in experimental build only. Never accepts arbitrary debugger commands. */
export function nativeFlowProjectUrl(senderUrl:string,projectId:string){
 if(new URL(senderUrl).origin!=='https://flow.google.com'||!/^[\w-]+$/.test(projectId))throw Error('FLOW_NATIVE_INVALID_TARGET');
 // sender.url can describe the document before a Flow SPA project transition.
 return 'https://flow.google.com/project/'+projectId;
}
export function shouldRescueFlowSubmit(state:{promptPresent:boolean;promptUnchanged:boolean;submitReady:boolean;generationVisible:boolean;newTileVisible:boolean;hasForm:boolean}){
 return state.promptPresent&&state.promptUnchanged&&state.submitReady&&!state.generationVisible&&!state.newTileVisible;
}
export async function activateNativeFlowGenerate(tabId:number,expectedUrl:string,exportToken?:string,expectedPrompt?:string){
 if(exportToken!==undefined&&!/^snap_[\w-]+$/.test(exportToken))throw Error('FLOW_NATIVE_INVALID_EXPORT_TOKEN');
 const expected=new URL(expectedUrl);
 if(expected.origin!=='https://flow.google.com'||!/^\/project\/[\w-]+$/.test(expected.pathname))throw Error('FLOW_NATIVE_INVALID_TARGET');
 if(!await chrome.permissions.contains({permissions:['debugger']}))throw Error('FLOW_NATIVE_PERMISSION_REQUIRED');
 const tab=await chrome.tabs.get(tabId);
 if(!tab.url||new URL(tab.url).origin!==expected.origin||new URL(tab.url).pathname!==expected.pathname)throw Error('FLOW_PROJECT_CHANGED: before attach; expected '+expected.pathname+'; tab '+(tab.url?new URL(tab.url).pathname:'unavailable'));
 const readPoint=async()=>{const results=await chrome.scripting.executeScript({target:{tabId},world:'MAIN',args:[exportToken||null,expectedPrompt||null],func:(token:string|null,expected:string|null)=>{
  try{
   const composer=document.querySelector<HTMLElement>('flow-base-prompt-box');
   const hasLayout=document.documentElement.getClientRects().length>0;
   const visible=(e:HTMLElement)=>!e.hidden&&e.getAttribute('aria-hidden')!=='true'&&(e.getClientRects().length>0||!hasLayout);
   const flowButtons=composer?Array.from(composer.querySelectorAll<HTMLButtonElement>('button')):[];
   const isGenerate=(e:HTMLButtonElement)=>e.classList.contains('generate-icon-button')||[e.getAttribute('aria-label'),e.title,e.innerText].some(value=>/^(generate|generate video|create|create video|tạo|tạo video|bắt đầu tạo)$/i.test((value||'').trim()));
   const exportTile=token?Array.from(document.querySelectorAll('flow-grid-tile-container')).find(t=>t.getAttribute('data-aiws-export')===token):null;
   if(token&&(!exportTile||exportTile.querySelector('flow-pending-tile')))throw Error('FLOW_VIDEO_NOT_READY');
   const button=token?Array.from(document.querySelectorAll<HTMLButtonElement>('[role=menuitem]')).find(e=>/^1080p/.test((e.textContent||'').trim())&&e.getAttribute('aria-disabled')!=='true'&&!e.disabled&&visible(e)):[...flowButtons.filter(isGenerate),...flowButtons.filter(e=>e.type==='submit'&&!isGenerate(e))].find(e=>visible(e)&&!e.disabled&&e.getAttribute('aria-disabled')!=='true');
   if(!button)throw Error(token?'FLOW_1080P_OPTION_NOT_VISIBLE':'FLOW_GENERATE_NOT_READY');
   if(button.disabled)throw Error(token?'FLOW_1080P_UNAVAILABLE':'FLOW_GENERATE_NOT_READY');
   if(button.getAttribute('aria-disabled')==='true')throw Error('FLOW_1080P_UNAVAILABLE');
   const box=button.getBoundingClientRect();
   const points=[[.5,.5],[.25,.5],[.75,.5],[.5,.25],[.5,.75]];
   for(const [rx,ry] of points){
     const x=box.left+box.width*rx,y=box.top+box.height*ry;
     const hit=document.elementFromPoint(x,y);
     // Angular Material's nested download submenu can report its own
     // cdk-overlay-pane as the hit target even though the enabled 1080p item
     // is rendered inside that pane. Let the scoped native click try; if the
     // menu stays open, the caller's tile-bound DOM fallback selects the same
     // exact 1080p item. A backdrop or unrelated overlay is still rejected.
     const ownPane:Element|null=button.closest('.cdk-overlay-pane');
     // Flow sometimes makes the prompt box (or its own CDK pane) the hit
     // target while the enabled arrow is visibly inside it. This is safe to
     // attempt: the guarded form submission below checks that the draft is
     // still present if the native pointer event only reaches that wrapper.
     const ownComposerWrapper=!token&&!!composer&&composer.contains(button)&&
       (hit===composer||(!!hit&&composer.contains(hit)&&hit.contains(button)));
     const ownComposerPane=!token&&!!composer&&!!ownPane&&ownPane.contains(composer)&&hit===ownPane;
     if(hit&&(button.contains(hit)||(hit===ownPane&&ownPane?.contains(button))||ownComposerWrapper||ownComposerPane)&&x>=0&&y>=0&&x<innerWidth&&y<innerHeight){
       const editor=composer?.querySelector<HTMLElement>('[contenteditable="true"][role="textbox"],textarea[aria-label*="prompt" i],textarea[placeholder*="prompt" i]');
       const promptText=editor instanceof HTMLTextAreaElement?editor.value:editor?.innerText||'';
       const normalize=(value:string)=>value.replace(/\s+/g,' ').trim().toLocaleLowerCase();
       if(!token&&(!normalize(promptText)||(expected&&normalize(promptText)!==normalize(expected))))throw Error('FLOW_PROMPT_NOT_VERIFIED');
       const tiles=Array.from(document.querySelectorAll<HTMLElement>('flow-grid-tile-container'));
       const tileSignature=tiles.map(tile=>`${tile.getAttribute('data-testid')||tile.getAttribute('aria-label')||''}:${(tile.textContent||'').replace(/\s+/g,' ').trim()}:${Array.from(tile.querySelectorAll<HTMLElement>('flow-image-tile img,flow-video-tile img,flow-video-tile video')).map(media=>media.getAttribute('src')||media.getAttribute('poster')||'').join(',')}`).join('|');
       return {x,y,projectPath:location.pathname,promptText,tileCount:tiles.length,tileSignature,promptUnchanged:expected?normalize(promptText)===normalize(expected):!!normalize(promptText)};
     }
   }
   throw Error(token?'FLOW_1080P_CONTROL_OBSCURED':'FLOW_GENERATE_OBSCURED');
  }catch(error){return {error:error instanceof Error?error.message:String(error),projectPath:location.pathname};}
 }});
  const point=results[0]?.result;
  if(point?.error)throw Error(point.error);
  if(!point||point.projectPath!==expected.pathname||!Number.isFinite(point.x)||!Number.isFinite(point.y))throw Error('FLOW_NATIVE_INVALID_POINT');
  return point as {x:number;y:number;projectPath:string};
 };
 const closeBlockingAccountPanel=async()=>{
   const [state]=await chrome.scripting.executeScript({target:{tabId},world:'MAIN',func:()=>{
     const panel=document.querySelector<HTMLElement>('flow-account-panel');
     if(!panel||!panel.getClientRects().length)return 'closed';
     const close=panel.querySelector<HTMLButtonElement>('button.close-btn,button[aria-label="Đóng bảng điều khiển tài khoản"]');
     if(!close)throw Error('FLOW_ACCOUNT_PANEL_BLOCKING');
     close.click();
     return 'closing';
   }});
   return state?.result;
 };
 await closeBlockingAccountPanel();
 const readReadyPoint=async()=>{
   let lastError:Error|undefined;
   // Flow animates its overlays, and the account panel's transparent backdrop
   // can remain briefly after closing. Never click through a live backdrop.
   for(let i=0;i<20;i++){
     try{return await readPoint();}catch(error:any){
       lastError=error;
       if(!/^(FLOW_1080P_(CONTROL_OBSCURED|OPTION_NOT_VISIBLE)|FLOW_GENERATE_OBSCURED)$/.test(error.message))throw error;
       await new Promise(resolve=>setTimeout(resolve,100));
     }
   }
   throw lastError;
 };
 await readReadyPoint(); // Refuse to attach when the requested control is absent.
 const target={tabId};let attached=false;
 try{
   await chrome.debugger.attach(target,'1.3');attached=true;
   const current=await chrome.tabs.get(tabId);
   if(!current.url||new URL(current.url).origin!==expected.origin||new URL(current.url).pathname!==expected.pathname)throw Error('FLOW_PROJECT_CHANGED: after attach; expected '+expected.pathname+'; tab '+(current.url?new URL(current.url).pathname:'unavailable'));
   // Attaching the debugger can change the visible viewport. Resolve the
   // target only after attachment so the coordinates match the click surface.
   const clickPoint=async(point:{x:number;y:number})=>{
     // Flow's Material submit control also responds to pointer entry. A direct
     // press/release could dispatch a trusted click without submitting the form.
     await chrome.debugger.sendCommand(target,'Input.dispatchMouseEvent',{type:'mouseMoved',x:point.x,y:point.y,button:'none',buttons:0});
     await chrome.debugger.sendCommand(target,'Input.dispatchMouseEvent',{type:'mousePressed',x:point.x,y:point.y,button:'left',buttons:1,clickCount:1});
     await chrome.debugger.sendCommand(target,'Input.dispatchMouseEvent',{type:'mouseReleased',x:point.x,y:point.y,button:'left',buttons:0,clickCount:1});
   };
   if(exportToken===undefined){
     // Commit the Slate editor before activating the form's submit control.
     await chrome.scripting.executeScript({target:{tabId},world:'MAIN',func:()=>{
       const composer=document.querySelector('flow-base-prompt-box');
       const active=document.activeElement;
       if(active instanceof HTMLElement&&composer?.contains(active)&&active.isContentEditable)active.blur();
     }});
   }
 const clickTarget=await readReadyPoint();
 if(exportToken===undefined&&(!(clickTarget as any).promptText?.trim()||(clickTarget as any).promptUnchanged!==true))throw Error('FLOW_PROMPT_NOT_VERIFIED: refusing Generate before the full prompt is present');
 const baselineTileCount=(clickTarget as any).tileCount||0;
 const baselineTileSignature=String((clickTarget as any).tileSignature||'');
 const promptForAttempt=expectedPrompt||String((clickTarget as any).promptText||'');
 await clickPoint(clickTarget);
   // The content driver owns submission verification and the single retry.
   if(exportToken!==undefined){
     const menuStillOpen=async()=>{await new Promise(r=>setTimeout(r,400));const [state]=await chrome.scripting.executeScript({target:{tabId},world:'MAIN',func:()=>Array.from(document.querySelectorAll<HTMLElement>('[role=menuitem]')).some(e=>/^1080p/.test((e.textContent||'').trim())&&e.getClientRects().length>0)});return state?.result===true;};
     if(await menuStillOpen()){
       await clickPoint(await readReadyPoint());
       if(await menuStillOpen()){
         // Some Flow menu versions handle a DOM click even when the debugger
         // input only focuses the item. Keep the fallback bound to this tile.
         await chrome.scripting.executeScript({target:{tabId},world:'MAIN',args:[exportToken],func:(token:string)=>{
           if(!Array.from(document.querySelectorAll('flow-grid-tile-container')).some(e=>e.getAttribute('data-aiws-export')===token))return;
           const item=Array.from(document.querySelectorAll<HTMLButtonElement>('[role=menuitem]')).find(e=>/^1080p/.test((e.textContent||'').trim())&&e.getClientRects().length>0);
           if(item&&!item.disabled&&item.getAttribute('aria-disabled')!=='true')item.click();
         }});
         if(await menuStillOpen())throw Error('FLOW_1080P_CLICK_NOT_ACKNOWLEDGED');
       }
     }
   }
   return {attempted:true}; // Content driver still requires generation-tile acknowledgement.
 }finally{if(attached)await chrome.debugger.detach(target).catch(error=>console.warn('[AI Workflow Studio] Native input detach failed',error.message));}
}
