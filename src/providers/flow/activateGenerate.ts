/** Bundled function executed in Flow's MAIN world. Uses only the visible UI. */
export function activateFlowGenerate(){
 if(location.hostname!=='flow.google.com')throw Error('FLOW_WRONG_ORIGIN');
 const composer=document.querySelector<HTMLElement>('flow-base-prompt-box');
 const hasLayout=document.documentElement.getClientRects().length>0;
 const buttons=composer?Array.from(composer.querySelectorAll<HTMLButtonElement>('button')):[];
 const isGenerate=(e:HTMLButtonElement)=>e.classList.contains('generate-icon-button')||[e.getAttribute('aria-label'),e.title,e.innerText].some(value=>/^(generate|generate video|create|create video|tạo|tạo video|bắt đầu tạo)$/i.test((value||'').trim()));
 const button=[...buttons.filter(isGenerate),...buttons.filter(e=>e.type==='submit'&&!isGenerate(e))].find(e=>!e.hidden&&e.getAttribute('aria-hidden')!=='true'&&(e.getClientRects().length>0||!hasLayout)&&!e.disabled&&e.getAttribute('aria-disabled')!=='true');
 if(!button||!button.isConnected||button.disabled)throw Error('FLOW_GENERATE_NOT_READY');
 const active=document.activeElement;
 if(active instanceof HTMLElement&&composer?.contains(active))active.blur();
 button.focus();
 const rect=button.getBoundingClientRect();
 const init={bubbles:true,cancelable:true,view:window,clientX:rect.left+rect.width/2,clientY:rect.top+rect.height/2,button:0};
 // Material controls can initialize on pointer interaction. Keep a single click attempt.
 button.dispatchEvent(new PointerEvent('pointerdown',{...init,pointerId:1,pointerType:'mouse',isPrimary:true,buttons:1}));
 button.dispatchEvent(new MouseEvent('mousedown',{...init,buttons:1}));
 button.dispatchEvent(new PointerEvent('pointerup',{...init,pointerId:1,pointerType:'mouse',isPrimary:true,buttons:0}));
 button.dispatchEvent(new MouseEvent('mouseup',{...init,buttons:0}));
 if(button.isConnected&&!button.disabled){
  if(button.form&&button.type==='submit')button.form.requestSubmit(button);
  else button.click();
 }
 return {attempted:true}; // Not an acknowledgement; content script must verify a new tile.
}
